BEGIN;

CREATE OR REPLACE FUNCTION pay_restock(p_order_id UUID,p_manual BOOLEAN DEFAULT true) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o RECORD; primary_amount NUMERIC; secondary_amount NUMERIC; ref TEXT;
BEGIN
  PERFORM app_require_role(true);
  IF p_manual IS NULL THEN RAISE EXCEPTION 'Payment method is required'; END IF;
  IF NOT p_manual AND auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server payout required'; END IF;
  PERFORM app_lock_accounts(); SELECT * INTO o FROM restock_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Restock not found'; END IF;
  IF o.payment_status IN ('paid','manual','processing') THEN RAISE EXCEPTION 'Payment already recorded or processing'; END IF;
  primary_amount:=o.debit_primary; secondary_amount:=o.borrowed_from_acc2b;
  IF NOT o.funds_debited THEN
    SELECT least(balance,o.total_amount) INTO primary_amount FROM accounts WHERE id='ACC_2A';
    secondary_amount:=o.total_amount-primary_amount;
    PERFORM app_post('ACC_2A',-primary_amount,'Restock payment '||o.id);
    PERFORM app_post('ACC_2B',-secondary_amount,'Restock shortfall '||o.id);
    PERFORM app_post('ACC_1',-o.total_amount,'Restock payment '||o.id);
  END IF;
  ref:=CASE WHEN p_manual THEN NULL ELSE coalesce(o.paystack_reference,'restock_'||o.id) END;
  UPDATE restock_orders SET funds_debited=true,debit_primary=primary_amount,borrowed_from_acc2b=secondary_amount,
    payment_status=CASE WHEN p_manual THEN 'manual' ELSE 'processing' END,paystack_reference=ref,
    paid_at=CASE WHEN p_manual THEN now() END WHERE id=o.id;
  RETURN ref;
END $$;

CREATE OR REPLACE FUNCTION resolve_approval(p_id UUID,p_actor UUID,p_approve BOOLEAN,p_payout BOOLEAN DEFAULT false)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r RECORD; primary_amount NUMERIC; secondary_amount NUMERIC:=0; exp UUID; ref TEXT;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server approval required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM user_profiles WHERE id=p_actor AND role IN ('admin','manager')) THEN RAISE EXCEPTION 'Manager role required'; END IF;
  PERFORM set_config('app.actor_id',p_actor::TEXT,true);
  PERFORM app_lock_accounts(); SELECT * INTO r FROM approval_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR r.status<>'pending' THEN RAISE EXCEPTION 'Request missing or already resolved'; END IF;
  IF NOT p_approve THEN
    UPDATE approval_requests SET status='denied',approved_by=p_actor,resolved_at=now() WHERE id=p_id; RETURN NULL;
  END IF;
  IF r.amount<=0 OR r.source_account NOT IN ('ACC_2A','ACC_2B','ACC_3') THEN RAISE EXCEPTION 'Invalid amount or source account'; END IF;
  IF p_payout AND (nullif(r.bank_code,'') IS NULL OR coalesce(r.account_number,'') !~ '^[0-9]{10}$'
    OR nullif(r.account_name,'') IS NULL) THEN RAISE EXCEPTION 'Verified payee bank details required'; END IF;
  SELECT least(balance,r.amount) INTO primary_amount FROM accounts WHERE id=r.source_account;
  IF r.source_account='ACC_3' THEN secondary_amount:=r.amount-primary_amount;
  ELSIF primary_amount<r.amount THEN RAISE EXCEPTION 'Insufficient source funds'; END IF;
  PERFORM app_post(r.source_account,-primary_amount,'Approved request '||r.id);
  PERFORM app_post('ACC_2B',-secondary_amount,'Expense shortfall '||r.id);
  PERFORM app_post('ACC_1',-r.amount,'Approved request '||r.id);
  IF r.type='expense' THEN
    INSERT INTO expenses(category,description,amount,is_loan_from_acc2b)
    VALUES(coalesce(r.category,'General'),r.description,r.amount,secondary_amount>0) RETURNING id INTO exp;
  END IF;
  ref:=CASE WHEN p_payout THEN 'approval_'||r.id END;
  UPDATE approval_requests SET status='approved',approved_by=p_actor,resolved_at=now(),expense_id=exp,
    debit_primary=primary_amount,debit_secondary=secondary_amount,funds_debited=true,
    payment_status=CASE WHEN p_payout THEN 'processing' ELSE 'manual' END,paystack_reference=ref WHERE id=p_id;
  RETURN ref;
END $$;

CREATE OR REPLACE FUNCTION reconcile_payout(p_reference TEXT,p_status TEXT,p_amount NUMERIC) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o RECORD; r RECORD;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server reconciliation required'; END IF;
  IF p_status NOT IN ('success','failed','reversed') THEN RETURN; END IF;
  PERFORM app_lock_accounts();
  SELECT * INTO o FROM restock_orders WHERE paystack_reference=p_reference FOR UPDATE;
  IF FOUND THEN
    IF o.total_amount<>p_amount THEN RAISE EXCEPTION 'Payout amount mismatch'; END IF;
    IF p_status='success' THEN
      IF o.payment_status='paid' THEN RETURN; END IF;
      IF NOT o.funds_debited THEN RAISE EXCEPTION 'Payout requires reconciliation: reservation released'; END IF;
      UPDATE restock_orders SET payment_status='paid',paid_at=now() WHERE id=o.id;
    ELSE
      IF o.payment_status='paid' AND p_status='failed' THEN RETURN; END IF;
      IF o.funds_debited THEN
        PERFORM app_post('ACC_2A',o.debit_primary,'Payout release '||p_reference);
        PERFORM app_post('ACC_2B',o.borrowed_from_acc2b,'Payout release '||p_reference);
        PERFORM app_post('ACC_1',o.total_amount,'Payout release '||p_reference);
      END IF;
      UPDATE restock_orders SET payment_status=p_status,funds_debited=false,paid_at=NULL WHERE id=o.id;
    END IF; RETURN;
  END IF;
  SELECT * INTO r FROM approval_requests WHERE paystack_reference=p_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF r.amount<>p_amount THEN RAISE EXCEPTION 'Payout amount mismatch'; END IF;
  IF p_status='success' THEN
    IF r.payment_status='paid' THEN RETURN; END IF;
    IF NOT r.funds_debited THEN RAISE EXCEPTION 'Payout requires reconciliation: reservation released'; END IF;
    UPDATE approval_requests SET payment_status='paid' WHERE id=r.id;
  ELSE
    IF r.payment_status='paid' AND p_status='failed' THEN RETURN; END IF;
    IF r.funds_debited THEN
      PERFORM app_post(r.source_account,r.debit_primary,'Payout release '||p_reference);
      PERFORM app_post('ACC_2B',r.debit_secondary,'Payout release '||p_reference);
      PERFORM app_post('ACC_1',r.amount,'Payout release '||p_reference);
    END IF;
    UPDATE approval_requests SET payment_status=p_status,funds_debited=false,expense_id=NULL WHERE id=r.id;
    DELETE FROM expenses WHERE id=r.expense_id;
  END IF;
END $$;

DO $$ DECLARE payment RECORD; BEGIN
  IF EXISTS(SELECT 1 FROM schema_migrations WHERE version='v7') THEN RETURN; END IF;
  PERFORM app_lock_accounts();
  FOR payment IN
    SELECT string_agg(DISTINCT description,', ') description,
      sum(CASE WHEN type='CREDIT' THEN amount ELSE -amount END*CASE WHEN account_id='ACC_1' THEN -1 ELSE 1 END) delta
    FROM ledger_entries GROUP BY created_at ORDER BY delta DESC,created_at
  LOOP
    PERFORM app_post('ACC_1',payment.delta,'Correction: '||payment.description);
  END LOOP;
END $$;
UPDATE accounts SET name='Operating Vault' WHERE id='ACC_1' AND name='Operating Vault (Gross Sales)';

INSERT INTO schema_migrations(version) VALUES('v7') ON CONFLICT DO NOTHING;
COMMIT;
