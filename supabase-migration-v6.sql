BEGIN;

CREATE OR REPLACE FUNCTION app_log_access(p_user_id UUID,p_action TEXT) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  INSERT INTO audit_trail(actor_id,action,table_name,record_id) VALUES(p_user_id,p_action,'access',p_user_id::TEXT)
$$;

CREATE OR REPLACE FUNCTION log_login() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
  PERFORM app_log_access(NEW.id,'LOGIN');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Could not record a sign-in: %',SQLERRM;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_audit_login ON auth.users;
CREATE TRIGGER trg_audit_login AFTER UPDATE ON auth.users FOR EACH ROW
  WHEN (NEW.last_sign_in_at IS NOT NULL AND NEW.last_sign_in_at IS DISTINCT FROM OLD.last_sign_in_at)
  EXECUTE FUNCTION log_login();

CREATE OR REPLACE FUNCTION record_failed_login(p_email TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user UUID;
BEGIN
  SELECT p.id INTO v_user FROM user_profiles p JOIN auth.users u ON u.id=p.id WHERE lower(u.email)=lower(trim(p_email));
  IF v_user IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user::TEXT,0));
  IF (SELECT count(*) FROM audit_trail WHERE created_at>now()-interval '15 minutes'
    AND actor_id=v_user AND action='LOGIN_FAILED')<5 THEN
    PERFORM app_log_access(v_user,'LOGIN_FAILED');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION consume_pin_attempt(p_user_id UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n INT;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server verification required'; END IF;
  INSERT INTO pin_attempts(user_id) VALUES(p_user_id) ON CONFLICT(user_id) DO UPDATE
    SET attempts=CASE WHEN pin_attempts.window_start<now()-interval '15 minutes' THEN 1 ELSE pin_attempts.attempts+1 END,
    window_start=CASE WHEN pin_attempts.window_start<now()-interval '15 minutes' THEN now() ELSE pin_attempts.window_start END
    RETURNING attempts INTO n;
  IF n=6 THEN
    BEGIN
      PERFORM app_log_access(p_user_id,'PIN_LOCKED');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Could not record a PIN block: %',SQLERRM;
    END;
  END IF;
  RETURN n<=5;
END $$;

CREATE OR REPLACE FUNCTION get_audit_events(p_from TIMESTAMPTZ,p_to TIMESTAMPTZ,p_actor TEXT DEFAULT NULL,
  p_kind TEXT DEFAULT NULL,p_limit INT DEFAULT 25,p_offset INT DEFAULT 0)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result JSONB;
BEGIN
  PERFORM app_require_role(true);
  IF p_from IS NULL OR p_to IS NULL OR p_from>=p_to THEN RAISE EXCEPTION 'Choose an end date on or after the start date'; END IF;
  WITH matched AS (
    SELECT * FROM (
      SELECT created_at,actor_id,CASE
        WHEN bool_or(table_name='access') THEN 'access'
        WHEN bool_or(table_name='user_profiles') THEN 'staff'
        WHEN bool_or(table_name='products' AND action='DELETE') THEN 'stock'
        WHEN bool_or(table_name='vendors' AND action='DELETE') THEN 'vendor'
        WHEN bool_or(table_name IN ('sale_returns','credit_returns')) THEN 'return'
        WHEN bool_or(table_name='customers') THEN 'customer'
        WHEN bool_or(table_name='credit_payments') THEN 'credit_payment'
        WHEN bool_or(table_name='credit_sales') THEN 'credit_sale'
        WHEN bool_or(table_name='transactions') THEN 'sale'
        WHEN bool_or(table_name IN ('approval_requests','expenses')) THEN 'expense'
        WHEN bool_or(table_name='restock_orders') THEN 'restock'
        WHEN bool_or(table_name IN ('products','stock_movements')) THEN 'stock'
        WHEN bool_or(table_name='vendors') THEN 'vendor'
        ELSE 'other' END kind
      FROM audit_trail
      WHERE created_at>=p_from AND created_at<p_to
        AND (p_actor IS NULL OR (p_actor='system' AND actor_id IS NULL) OR actor_id::TEXT=p_actor)
      GROUP BY created_at,actor_id) grouped
    WHERE p_kind IS NULL OR kind=p_kind
  ), page AS (
    SELECT * FROM matched ORDER BY created_at DESC,actor_id
    LIMIT least(greatest(p_limit,1),200) OFFSET greatest(p_offset,0)
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),'events',coalesce((
    SELECT jsonb_agg(jsonb_build_object('at',p.created_at,'actor_id',p.actor_id,'actor_name',u.full_name,'kind',p.kind,
      'entries',(SELECT jsonb_agg(jsonb_build_object('id',a.id,'table',a.table_name,'action',a.action,'old',a.old_data,
          'new',CASE WHEN a.table_name='sale_returns' THEN a.new_data||jsonb_build_object('product_name',
            (SELECT i.product_name FROM transaction_items i WHERE i.id=(a.new_data->>'transaction_item_id')::UUID))
            WHEN a.table_name='credit_returns' THEN a.new_data||jsonb_build_object('product_name',
            (SELECT i.product_name FROM credit_sale_items i WHERE i.id=(a.new_data->>'credit_sale_item_id')::UUID
              OR i.credit_sale_id=(a.new_data->>'credit_sale_id')::UUID))
            ELSE a.new_data END) ORDER BY a.ctid)
        FROM audit_trail a WHERE a.created_at=p.created_at AND a.actor_id IS NOT DISTINCT FROM p.actor_id))
      ORDER BY p.created_at DESC,p.actor_id)
    FROM page p LEFT JOIN user_profiles u ON u.id=p.actor_id),'[]')) INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION app_log_access(UUID,TEXT),log_login(),record_failed_login(TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_log_access(UUID,TEXT),record_failed_login(TEXT) TO service_role;

INSERT INTO schema_migrations(version) VALUES('v6') ON CONFLICT DO NOTHING;
COMMIT;
