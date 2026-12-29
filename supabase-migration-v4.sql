BEGIN;

DROP POLICY IF EXISTS staff_read ON audit_trail;
DROP POLICY IF EXISTS manager_read ON audit_trail;
CREATE POLICY manager_read ON audit_trail FOR SELECT TO authenticated USING (app_role() IN ('admin','manager'));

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
        WHEN bool_or(table_name='user_profiles') THEN 'staff'
        WHEN bool_or(table_name='products' AND action='DELETE') THEN 'stock'
        WHEN bool_or(table_name='vendors' AND action='DELETE') THEN 'vendor'
        WHEN bool_or(table_name='sale_returns') THEN 'return'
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
            ELSE a.new_data END) ORDER BY a.ctid)
        FROM audit_trail a WHERE a.created_at=p.created_at AND a.actor_id IS NOT DISTINCT FROM p.actor_id))
      ORDER BY p.created_at DESC,p.actor_id)
    FROM page p LEFT JOIN user_profiles u ON u.id=p.actor_id),'[]')) INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION get_audit_events(TIMESTAMPTZ,TIMESTAMPTZ,TEXT,TEXT,INT,INT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION get_audit_events(TIMESTAMPTZ,TIMESTAMPTZ,TEXT,TEXT,INT,INT) TO authenticated,service_role;

INSERT INTO schema_migrations(version) VALUES('v4') ON CONFLICT DO NOTHING;
COMMIT;
