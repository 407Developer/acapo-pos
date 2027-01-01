BEGIN;

CREATE TABLE IF NOT EXISTS organizations(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK(name=trim(name) AND length(name) BETWEEN 1 AND 80),
  receipt_footer TEXT NOT NULL DEFAULT '' CHECK(length(receipt_footer)<=200),
  online_payments BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

DO $$ DECLARE first_org UUID; tab TEXT; BEGIN
  IF EXISTS(SELECT 1 FROM schema_migrations WHERE version='v8') THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM user_profiles) THEN
    INSERT INTO organizations(name,receipt_footer,online_payments)
      VALUES('Jobon Ltd','Quality Materials, Trusted Service',true) RETURNING id INTO first_org;
  ELSIF EXISTS(SELECT 1 FROM accounts WHERE balance<>0 OR (id,name) NOT IN (VALUES
      ('ACC_1','Operating Vault'),('ACC_2A','Stock Capital'),('ACC_2B','Retained Profit'),('ACC_3','Expense Reserve')))
    OR EXISTS(SELECT 1 FROM audit_trail WHERE table_name<>'accounts' OR action<>'INSERT'
      OR record_id NOT IN ('ACC_1','ACC_2A','ACC_2B','ACC_3')) THEN
    RAISE EXCEPTION 'This database has records but no staff. Add the staff member who owns them, then run v8 again.';
  ELSE
    DELETE FROM accounts;
    DELETE FROM audit_trail;
  END IF;
  FOREACH tab IN ARRAY ARRAY['products','accounts','ledger_entries','expenses','transactions','transaction_items',
    'user_profiles','approval_requests','credit_sales','credit_payments','credit_sale_items','credit_returns','customers',
    'vendors','restock_orders','stock_movements','sale_returns','audit_trail'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN organization_id UUID NOT NULL DEFAULT %L REFERENCES organizations(id)',tab,first_org);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN organization_id DROP DEFAULT',tab);
    EXECUTE format('CREATE INDEX %I ON %I(organization_id)',tab||'_organization',tab);
  END LOOP;
  ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_account_id_fkey;
  ALTER TABLE accounts DROP CONSTRAINT accounts_pkey, ADD PRIMARY KEY(organization_id,id);
  ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_account_id_fkey
    FOREIGN KEY(organization_id,account_id) REFERENCES accounts(organization_id,id);
  ALTER TABLE products DROP CONSTRAINT products_sku_key, ADD CONSTRAINT products_sku_key UNIQUE(organization_id,sku);
  ALTER TABLE transactions DROP CONSTRAINT transactions_checkout_key_key,
    ADD CONSTRAINT transactions_checkout_key_key UNIQUE(organization_id,checkout_key);
  ALTER TABLE credit_sales DROP CONSTRAINT credit_sales_sale_key_key,
    ADD CONSTRAINT credit_sales_sale_key_key UNIQUE(organization_id,sale_key);
  ALTER TABLE credit_returns DROP CONSTRAINT credit_returns_return_key_key,
    ADD CONSTRAINT credit_returns_return_key_key UNIQUE(organization_id,return_key);
  ALTER TABLE credit_payments DROP CONSTRAINT credit_payments_reference_key,
    ADD CONSTRAINT credit_payments_reference_key UNIQUE(organization_id,reference);
  DROP INDEX customers_identity;
  CREATE UNIQUE INDEX customers_identity ON customers(organization_id,lower(name),coalesce(phone,''),coalesce(email,''));
END $$;

CREATE OR REPLACE FUNCTION app_role() RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT role FROM user_profiles WHERE id=auth.uid() AND active
$$;
CREATE OR REPLACE FUNCTION app_org() RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT CASE WHEN auth.role()='service_role'
    THEN (nullif(current_setting('request.headers',true),'')::JSONB->>'x-organization-id')::UUID
    ELSE (SELECT organization_id FROM user_profiles WHERE id=auth.uid() AND active) END
$$;
REVOKE ALL ON FUNCTION app_org() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_org() TO authenticated,service_role;

CREATE OR REPLACE FUNCTION log_audit() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old_row JSONB; new_row JSONB;
BEGIN
  IF TG_OP<>'INSERT' THEN old_row:=to_jsonb(OLD)-'pin_hash'-'account_number'; END IF;
  IF TG_OP<>'DELETE' THEN new_row:=to_jsonb(NEW)-'pin_hash'-'account_number'; END IF;
  INSERT INTO audit_trail(organization_id,actor_id,action,table_name,record_id,old_data,new_data)
    VALUES((coalesce(new_row,old_row)->>'organization_id')::UUID,
      coalesce(auth.uid(),nullif(current_setting('app.actor_id',true),'')::UUID),TG_OP,TG_TABLE_NAME,
      coalesce(new_row,old_row)->>'id',old_row-'organization_id',new_row-'organization_id');
  RETURN coalesce(NEW,OLD);
END $$;
CREATE OR REPLACE FUNCTION app_log_access(p_user_id UUID,p_action TEXT) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  INSERT INTO audit_trail(organization_id,actor_id,action,table_name,record_id)
    SELECT organization_id,id,p_action,'access',id::TEXT FROM user_profiles WHERE id=p_user_id
$$;

DROP FUNCTION IF EXISTS bootstrap_admin(UUID,TEXT,TEXT);
CREATE OR REPLACE FUNCTION register_organization(p_user_id UUID,p_name TEXT,p_full_name TEXT,p_pin_hash TEXT) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE org UUID;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server setup required'; END IF;
  IF nullif(trim(p_name),'') IS NULL THEN RAISE EXCEPTION 'Organization name is required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('register_organization',0));
  IF (SELECT count(*) FROM organizations WHERE created_at>now()-INTERVAL '1 hour')>=20 THEN
    RAISE EXCEPTION 'Too many new organizations right now. Try again in an hour.';
  END IF;
  IF EXISTS(SELECT 1 FROM user_profiles WHERE id=p_user_id) THEN
    RAISE EXCEPTION 'This account already belongs to an organization';
  END IF;
  PERFORM set_config('app.actor_id',p_user_id::TEXT,true);
  INSERT INTO organizations(name) VALUES(trim(p_name)) RETURNING id INTO org;
  INSERT INTO user_profiles(organization_id,id,full_name,role,pin_hash) VALUES(org,p_user_id,trim(p_full_name),'admin',p_pin_hash);
  INSERT INTO accounts(organization_id,id,name,balance) VALUES(org,'ACC_1','Operating Vault',0),
    (org,'ACC_2A','Stock Capital',0),(org,'ACC_2B','Retained Profit',0),(org,'ACC_3','Expense Reserve',0);
  RETURN org;
END $$;
REVOKE ALL ON FUNCTION register_organization(UUID,TEXT,TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION register_organization(UUID,TEXT,TEXT,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION update_team_member(p_user_id UUID,p_role TEXT DEFAULT NULL,p_active BOOLEAN DEFAULT NULL) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
  IF app_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Only an admin can change the team' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM user_profiles WHERE role='admin' AND active ORDER BY id FOR UPDATE;
  IF (p_role<>'admin' OR NOT p_active)
    AND NOT EXISTS(SELECT 1 FROM user_profiles WHERE role='admin' AND active AND id<>p_user_id) THEN
    RAISE EXCEPTION 'Keep at least one active admin';
  END IF;
  UPDATE user_profiles SET role=coalesce(p_role,role),active=coalesce(p_active,active) WHERE id=p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team member not found'; END IF;
END $$;
REVOKE ALL ON FUNCTION update_team_member(UUID,TEXT,BOOLEAN) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION update_team_member(UUID,TEXT,BOOLEAN) TO authenticated;

DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='app_owner') THEN CREATE ROLE app_owner NOLOGIN; END IF;
  EXECUTE format('GRANT app_owner TO %I WITH INHERIT TRUE, SET TRUE',current_user);
END $$;
GRANT anon TO app_owner;
GRANT USAGE,CREATE ON SCHEMA public TO app_owner;
DO $$ DECLARE tab TEXT; policy RECORD; fn RECORD; BEGIN
  FOREACH tab IN ARRAY ARRAY['products','accounts','ledger_entries','expenses','transactions','transaction_items',
    'user_profiles','approval_requests','credit_sales','credit_payments','credit_sale_items','credit_returns','customers',
    'vendors','restock_orders','stock_movements','sale_returns','audit_trail'] LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN organization_id SET DEFAULT app_org()',tab);
    FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=tab LOOP
      EXECUTE format('DROP POLICY %I ON %I',policy.policyname,tab);
    END LOOP;
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON %I TO app_owner',tab);
    EXECUTE format('CREATE POLICY own_organization ON %I TO app_owner
      USING(organization_id=(SELECT app_org())) WITH CHECK(organization_id=(SELECT app_org()))',tab);
    IF tab<>'audit_trail' THEN
      EXECUTE format('CREATE POLICY staff_read ON %I FOR SELECT TO authenticated USING(organization_id=(SELECT app_org()))',tab);
    END IF;
  END LOOP;
  FOR fn IN SELECT oid::regprocedure signature,prosecdef AND proname NOT IN ('app_role','app_org','app_require_role',
      'app_log_access','log_audit','log_login','record_failed_login','consume_pin_attempt','register_organization') AS scoped
    FROM pg_proc WHERE pronamespace='public'::regnamespace AND prorettype<>'trigger'::regtype
      AND proname ~ '^(app_|adjust_stock|get_|list_customers|pay_restock|process_checkout|reconcile_payout|record_|resolve_approval|save_customer|settle_|update_|write_off_)' LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO app_owner',fn.signature);
    IF fn.scoped THEN EXECUTE format('ALTER FUNCTION %s OWNER TO app_owner',fn.signature); END IF;
  END LOOP;
END $$;
REVOKE CREATE ON SCHEMA public FROM app_owner;

CREATE POLICY manager_read ON audit_trail FOR SELECT TO authenticated
  USING(organization_id=(SELECT app_org()) AND app_role() IN ('admin','manager'));
CREATE POLICY manager_products ON products TO authenticated
  USING(organization_id=(SELECT app_org()) AND app_role() IN ('admin','manager'))
  WITH CHECK(organization_id=(SELECT app_org()) AND app_role() IN ('admin','manager'));
CREATE POLICY manager_vendors ON vendors TO authenticated
  USING(organization_id=(SELECT app_org()) AND app_role() IN ('admin','manager'))
  WITH CHECK(organization_id=(SELECT app_org()) AND app_role() IN ('admin','manager'));
CREATE POLICY staff_submit_approval ON approval_requests FOR INSERT TO authenticated
  WITH CHECK(organization_id=(SELECT app_org()) AND requested_by=auth.uid() AND status='pending' AND NOT funds_debited
    AND approved_by IS NULL AND resolved_at IS NULL AND expense_id IS NULL AND paystack_reference IS NULL
    AND debit_primary=0 AND debit_secondary=0 AND payment_status='pending' AND amount>0);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON organizations FROM PUBLIC,anon,authenticated;
GRANT ALL ON organizations TO service_role;
GRANT SELECT,UPDATE(name,receipt_footer) ON organizations TO authenticated;
DROP POLICY IF EXISTS staff_read ON organizations;
CREATE POLICY staff_read ON organizations FOR SELECT TO authenticated USING(id=(SELECT app_org()));
DROP POLICY IF EXISTS admin_update ON organizations;
CREATE POLICY admin_update ON organizations FOR UPDATE TO authenticated
  USING(id=(SELECT app_org()) AND app_role()='admin');
GRANT SELECT(active) ON user_profiles TO authenticated;

INSERT INTO schema_migrations(version) VALUES('v8') ON CONFLICT DO NOTHING;
COMMIT;
