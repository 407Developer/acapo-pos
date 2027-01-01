BEGIN;
DROP FUNCTION IF EXISTS process_checkout_cart(JSONB,TEXT,UUID,NUMERIC);
CREATE OR REPLACE FUNCTION process_checkout_cart(p_items JSONB,p_customer_name TEXT,
  p_checkout_key UUID DEFAULT NULL,p_expense_percent NUMERIC DEFAULT 20,
  p_sold_at TIMESTAMPTZ DEFAULT NULL) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE item RECORD; product RECORD; tx UUID; revenue NUMERIC:=0; cost NUMERIC:=0; quoted NUMERIC;
BEGIN
  PERFORM app_require_role(); PERFORM app_lock_accounts();
  IF p_checkout_key IS NOT NULL THEN
    SELECT id INTO tx FROM transactions WHERE checkout_key=p_checkout_key;
    IF FOUND THEN RETURN tx; END IF;
  END IF;
  IF nullif(trim(p_customer_name),'') IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN
    RAISE EXCEPTION 'Customer and cart are required';
  END IF;
  IF jsonb_array_length(p_items)=0 OR jsonb_array_length(p_items)>100
    OR p_expense_percent IS NULL OR p_expense_percent<0 OR p_expense_percent>100 THEN
    RAISE EXCEPTION 'Invalid cart or expense percentage';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) x WHERE
    x->>'product_id' IS NULL OR coalesce(x->>'quantity','') !~ '^[1-9][0-9]*$') THEN
    RAISE EXCEPTION 'Each cart quantity must be a positive integer';
  END IF;
  INSERT INTO transactions(id,customer_name,checkout_key,created_at)
  VALUES(coalesce(p_checkout_key,gen_random_uuid()),trim(p_customer_name),p_checkout_key,
    least(now(),greatest(coalesce(p_sold_at,now()),now()-INTERVAL '30 days'))) RETURNING id INTO tx;
  FOR item IN SELECT (x->>'product_id')::UUID product_id,sum((x->>'quantity')::INT)::INT quantity
    FROM jsonb_array_elements(p_items) x GROUP BY 1 ORDER BY 1 LOOP
    SELECT * INTO product FROM products WHERE id=item.product_id FOR UPDATE;
    IF NOT FOUND OR product.stock_quantity<item.quantity THEN RAISE EXCEPTION 'Insufficient stock'; END IF;
    IF product.sell_price<product.cost_price THEN RAISE EXCEPTION 'Selling below cost is not supported'; END IF;
    SELECT (x->>'unit_price')::NUMERIC INTO quoted FROM jsonb_array_elements(p_items) x
      WHERE (x->>'product_id')::UUID=product.id AND (x->>'unit_price')::NUMERIC<>product.sell_price LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'The price of % was ₦%, and it is now ₦%.',product.name,
        to_char(quoted,'FM999,999,999,990.00'),to_char(product.sell_price,'FM999,999,999,990.00');
    END IF;
    INSERT INTO transaction_items(transaction_id,product_id,product_name,quantity,unit_price,cost_price,expense_percent,expense_amount)
    VALUES(tx,product.id,product.name,item.quantity,product.sell_price,product.cost_price,p_expense_percent,
      round((revenue-cost+(product.sell_price-product.cost_price)*item.quantity)*p_expense_percent/100,2)
      -round((revenue-cost)*p_expense_percent/100,2));
    UPDATE products SET stock_quantity=stock_quantity-item.quantity WHERE id=product.id;
    revenue:=revenue+product.sell_price*item.quantity; cost:=cost+product.cost_price*item.quantity;
  END LOOP;
  UPDATE transactions SET amount_received=revenue,cost_received=cost WHERE id=tx;
  PERFORM app_allocate(revenue,cost,round((revenue-cost)*p_expense_percent/100,2),'POS '||tx);
  RETURN tx;
END $$;

GRANT CREATE ON SCHEMA public TO app_owner;
ALTER FUNCTION process_checkout_cart(JSONB,TEXT,UUID,NUMERIC,TIMESTAMPTZ) OWNER TO app_owner;
REVOKE CREATE ON SCHEMA public FROM app_owner;
REVOKE ALL ON FUNCTION process_checkout_cart(JSONB,TEXT,UUID,NUMERIC,TIMESTAMPTZ) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION process_checkout_cart(JSONB,TEXT,UUID,NUMERIC,TIMESTAMPTZ) TO authenticated;

INSERT INTO schema_migrations(version) VALUES('v9') ON CONFLICT DO NOTHING;
COMMIT;
