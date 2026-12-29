# Data migration v2

Back up the Supabase database and test this migration against a staging copy first. The SQL is transactional and rerunnable. Do not rerun older migrations afterward: they replace the corrected functions and policies. Reapply v2, then v3 and every later file in order, if an earlier migration was accidentally rerun. v2 replaces functions that the later files correct.

## Preflight

```sql
SELECT id, balance FROM accounts WHERE balance < 0;
SELECT id, name, stock_quantity, cost_price, sell_price FROM products
WHERE stock_quantity < 0 OR cost_price < 0 OR sell_price < 0;
SELECT id, total_amount, amount_paid FROM credit_sales
WHERE amount_paid < 0 OR amount_paid > total_amount;
```

Reconcile invalid rows against the actual business records. v2 aborts on negative balances or invalid stock/prices instead of silently changing the books. Ensure accounts ACC_1, ACC_2A, ACC_2B, and ACC_3 exist. Existing users must have profiles; unprofiled or anonymous clients lose financial access after v2.

## Backfill behavior

- Missing product IDs are matched only when a product name is unique. Ambiguous or deleted products stay unlinked.
- Historic sale costs use the linked product's cost at migration time and set `cost_estimated=true`. Missing costs stay null and are explicitly reported as unknown. These are estimates, not recovered historical purchase prices. Verify them against source records if precise historic profit is required.
- Transaction cash totals/costs are populated from existing items. New sales store exact original unit cost and expense allocation snapshots.
- Paid legacy credit sales have `amount_paid` repaired when zero. Existing receipts are seeded into `credit_payments` without posting ledger entries again. They carry `legacy_` references. No duplicate stock movement is created during credit collection.
- Every pre-v2 restock is marked `funds_debited=true`, with its original ACC_2A/ACC_2B split. This preserves the old receipt-time debit even when payment status is pending. Paying a migrated order must not debit it again. New restocks remain unfunded until payment.
- Existing ledger balances are preserved. The migration does not attempt to undo old negative-account spending, reconstruct exact old costs, or repair duplicate historical payouts automatically.
- Broad MVP RLS policies and legacy unchecked RPC overload permissions are removed. Staff can read business records; managers/admins manage inventory and vendors. Financial writes go through checked RPCs. Only the server service role reads PIN hashes, assigns roles, resolves approvals, and reconciles payouts.

## Payment timing and retries

Manual payment debits funds once when confirmed. Paystack initiation reserves the allocation so another expense cannot spend those funds while the transfer is pending. Verified success finalizes it; verified failed/reversed status restores the original allocation once. Reservations remain on ambiguous network errors. Use Check payout status, the signed webhook, and the Paystack dashboard to reconcile those cases. Do not manually pay an order whose transfer is processing.

A failed/reversed vendor transfer cannot automatically start a second transfer. Reconcile the old reference first, then record a genuine manual payment. Never generate a replacement reference to retry an uncertain transfer. An out-of-order success after funds were released raises a reconciliation error. Gateway fees must be recorded separately as expenses.

Credit payments reject overpayments. A stale payment link paid after another collection can therefore require manual refund/reconciliation. The webhook returns a failure for this case so it remains visible and retryable; it never silently books excess revenue.

## Post-migration checks

```sql
SELECT * FROM schema_migrations WHERE version = 'v2';
SELECT count(*) AS estimated_items FROM transaction_items WHERE cost_estimated;
SELECT count(*) AS unknown_items FROM transaction_items WHERE cost_price IS NULL;
SELECT id, balance FROM accounts WHERE balance < 0;
SELECT id, total_amount, debit_primary, borrowed_from_acc2b, funds_debited
FROM restock_orders ORDER BY created_at DESC LIMIT 20;
```

Run the smoke test in the deployment guide with test data. Historical audit events start when v2 is applied; they are not fabricated for earlier activity. Restoring a database backup is the rollback path for a failed operational rollout; removing constraints or reinstalling the old unchecked functions is not a financial rollback.

## Customer records in v5

v5 creates one customer for each different name and email pair on existing credit sales, and one item for each existing sale. It cannot tell that two spellings are the same person, so check the Customers page afterward.

The live database already has an earlier `v3` row and a `credit_returns` table that recorded one return for a whole sale. v5 keeps those returns and moves them to the new layout. It also removes the old `return_credit_sale` function, because `record_credit_return` replaces it. Run every file from v3 on, even though `schema_migrations` already lists `v3`.

## Account 1 in v7

Before v7, restocks and expenses left ACC_1 unchanged, so it showed all sales ever collected. From v7 it goes down with each payment. The first run adds one `Correction:` ledger entry to ACC_1 for each earlier payment. It matches ledger entries by their time and leaves the other accounts unchanged. A second run adds nothing.

After v7, this query must return zero if every opening balance also matched:

```sql
SELECT sum(CASE WHEN id = 'ACC_1' THEN balance ELSE -balance END) FROM accounts;
```
