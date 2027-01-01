BEGIN;

CREATE OR REPLACE VIEW restock_needs WITH (security_invoker=true) AS
  SELECT product_id,(sum(needed)-least(0,min(running)))::INT AS quantity FROM (
    SELECT m.product_id,-m.quantity_change AS needed,sum(-m.quantity_change)
      OVER(PARTITION BY m.product_id ORDER BY coalesce(t.created_at,m.created_at),m.id) AS running
    FROM stock_movements m LEFT JOIN transactions t ON m.movement_type='sale' AND t.id=m.reference_id
    WHERE m.product_id IS NOT NULL AND m.movement_type<>'adjustment'
  ) changes
  GROUP BY product_id HAVING sum(needed)>least(0,min(running));
REVOKE ALL ON restock_needs FROM PUBLIC,anon,authenticated;
GRANT SELECT ON restock_needs TO authenticated;

INSERT INTO schema_migrations(version) VALUES('v10') ON CONFLICT DO NOTHING;
COMMIT;
