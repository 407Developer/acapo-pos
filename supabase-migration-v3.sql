BEGIN;

CREATE OR REPLACE FUNCTION app_today() RETURNS DATE LANGUAGE sql STABLE SET search_path=public AS $$
  SELECT (now() AT TIME ZONE 'Africa/Lagos')::date
$$;

CREATE OR REPLACE FUNCTION app_email(p_email TEXT) RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE email TEXT:=lower(nullif(trim(p_email),''));
BEGIN
  IF email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RAISE EXCEPTION 'Enter a valid customer email'; END IF;
  RETURN email;
END $$;

CREATE OR REPLACE FUNCTION record_credit_sale(p_product_id UUID,p_quantity INT,p_customer_name TEXT,
  p_due_date DATE DEFAULT NULL,p_notes TEXT DEFAULT NULL,p_customer_email TEXT DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE product RECORD; credit UUID;
BEGIN
  PERFORM app_require_role();
  IF nullif(trim(p_customer_name),'') IS NULL OR p_quantity IS NULL OR p_quantity<=0 THEN RAISE EXCEPTION 'Customer and positive quantity are required'; END IF;
  IF p_due_date<app_today() THEN RAISE EXCEPTION 'The due date cannot be in the past'; END IF;
  SELECT * INTO product FROM products WHERE id=p_product_id FOR UPDATE;
  IF NOT FOUND OR product.stock_quantity<p_quantity THEN RAISE EXCEPTION 'Insufficient stock'; END IF;
  IF product.sell_price<=0 OR product.sell_price<product.cost_price THEN RAISE EXCEPTION 'Invalid selling price'; END IF;
  UPDATE products SET stock_quantity=stock_quantity-p_quantity WHERE id=p_product_id;
  INSERT INTO credit_sales(customer_name,customer_email,product_id,product_name,quantity,unit_price,cost_price,total_amount,due_date,notes)
  VALUES(trim(p_customer_name),app_email(p_customer_email),product.id,product.name,p_quantity,product.sell_price,product.cost_price,product.sell_price*p_quantity,p_due_date,nullif(trim(p_notes),''))
  RETURNING id INTO credit; RETURN credit;
END $$;

CREATE OR REPLACE FUNCTION update_credit_sale(p_credit_sale_id UUID,p_customer_name TEXT,p_customer_email TEXT,
  p_due_date DATE,p_notes TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sale RECORD;
BEGIN
  PERFORM app_require_role();
  IF nullif(trim(p_customer_name),'') IS NULL THEN RAISE EXCEPTION 'Customer name is required'; END IF;
  SELECT * INTO sale FROM credit_sales WHERE id=p_credit_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credit sale not found'; END IF;
  IF p_due_date IS DISTINCT FROM sale.due_date THEN
    IF app_role() NOT IN ('admin','manager') THEN RAISE EXCEPTION 'Only a manager or admin can change the due date'; END IF;
    IF sale.status<>'outstanding' THEN RAISE EXCEPTION 'This credit sale is closed, so its due date cannot change'; END IF;
    IF p_due_date<app_today() THEN RAISE EXCEPTION 'The due date cannot be in the past'; END IF;
  END IF;
  UPDATE credit_sales SET customer_name=trim(p_customer_name),customer_email=app_email(p_customer_email),
    due_date=p_due_date,notes=nullif(trim(p_notes),'') WHERE id=sale.id;
END $$;

REVOKE ALL ON FUNCTION app_today(),app_email(TEXT),record_credit_sale(UUID,INT,TEXT,DATE,TEXT,TEXT),
  update_credit_sale(UUID,TEXT,TEXT,DATE,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_today(),app_email(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION record_credit_sale(UUID,INT,TEXT,DATE,TEXT,TEXT),
  update_credit_sale(UUID,TEXT,TEXT,DATE,TEXT) TO authenticated,service_role;

INSERT INTO schema_migrations(version) VALUES('v3') ON CONFLICT DO NOTHING;
COMMIT;
