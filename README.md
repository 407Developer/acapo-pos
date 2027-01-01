# Acapo POS

A mobile-first Next.js accounting POS with inventory, credit collections, protected ledger allocations, restocking, approvals, returns, reports, and an audit trail.

Production app: https://acapo-pos.vercel.app

Every collected sale allocates revenue to ACC_1, cost to ACC_2A, 80% of gross profit to ACC_2B, and 20% to ACC_3. Restocks use ACC_2A with an ACC_2B fallback. Expenses use ACC_3 with an ACC_2B fallback. Every payment also leaves ACC_1, and a failed or reversed payout goes back to it, so ACC_1 is the money on hand and always equals ACC_2A + ACC_2B + ACC_3. Do not sum all four. Payments fail atomically when funds are insufficient.

## Local setup

Use Node.js 24 LTS and npm.

```sh
npm ci
cp .env.example .env.local
# Fill in the keys, then apply the database migrations below.
npm run dev
```

For a fresh Supabase database, run these files in SQL Editor in this order:

1. `supabase-migration-base.sql`
2. `supabase-migration.sql`
3. `supabase-migration-auth.sql`
4. `supabase-migration-credit.sql`
5. `supabase-migration-restock.sql`
6. `supabase-migration-v2.sql`
7. `supabase-migration-v3.sql`
8. `supabase-migration-v4.sql`
9. `supabase-migration-v5.sql`
10. `supabase-migration-v6.sql`
11. `supabase-migration-v7.sql`
12. `supabase-migration-v8.sql`
13. `supabase-migration-v9.sql`
14. `supabase-migration-v10.sql`

Existing installations need only the files after the last one they applied; `SELECT version FROM schema_migrations` lists them from v2 on. Read [the v2 guide](docs/migration-v2.md) before applying v2 to existing data. Apply a migration before you deploy the app version that needs it. If you rerun v2, rerun every later file after it, in order. Migration files are committed for operator review; the app does not run them on startup.

To build the Android app, read [the Android guide](docs/android-app.md).

Visit `/signup` to register an organization. This creates the organization, its four empty accounts, and its first admin, who signs in at once. No email proof is asked, and at most 20 organizations can register in one hour. The server makes every account, so you can turn off public email signup in Supabase.

## Workflows

- **Organizations and roles:** every record belongs to one organization, and the database refuses reads and writes across organizations. An admin renames the organization, sets the receipt footer, adds team members, changes their role, and turns their access off or on in Settings. Each organization always keeps one active admin. Managers approve payments and returns; cashiers sell and record payments. The app has one Paystack key, so online payments work only for an organization with `online_payments` turned on in the `organizations` table. Other organizations confirm payments by hand.
- **Mobile navigation:** Dashboard, Checkout, Inventory, and Credit are in the bottom bar. More opens all pages. Desktop uses the sidebar. Controls have 44px minimum touch targets, and tables scroll within their cards.
- **Checkout:** add several products to a cart. One atomic `process_checkout_cart` call checks stock, captures prices/costs, creates one receipt, and allocates funds. An unchanged cart retains its idempotency key when a request fails. The key is also the number of the sale, so it is unique across all organizations. Receipts use the exact returned transaction ID.
- **Offline:** without internet, the phone app, and a website tab that is already open, show the last saved data with a notice that gives its date and time. When the internet returns, the notice stays until the page has new data. Checkout still works: the sale is kept on the device, lowers the stock shown there, and is sent once when the internet returns, with the time of the sale. If the stock ran out or the price of any product changed in the meantime, the sale is refused and stays on screen until staff fix the cause and try again, or remove it. Only the phone app can make the receipt without internet; on the website, use Download receipt when the internet returns. Everything else needs internet. Signing out clears the saved data but keeps unsent sales for the same account.
- **Customers:** each customer has one record with contact details, an optional credit limit, and the total they owe. The page searches by name, phone, or email and can list only customers who owe money. Any staff member can add or correct a customer; only managers/admins can change the limit. A sale that would pass the limit is refused for everyone until a manager/admin raises it.
- **Credit:** one sale can hold several products for one customer. Issuing goods reduces stock once, and a retry of the same form does not record a second sale. Record any positive payment up to the remaining balance with `record_credit_payment`. Each receipt allocates only its proportionate cost and profit; the final payment closes the invoice. Payment history preserves references and shows who recorded each payment. Write-offs record only the unpaid balance as bad debt. The list searches customers, products, and notes, and filters by outstanding, overdue, paid, returned, and written off. Each sale has a PDF invoice, or a receipt once it is settled. A sale is overdue the day after its due date, in Lagos time. Staff can correct the notes; only managers/admins can move a due date. Name and email changes on the customer record also update their outstanding sales. Customers who pay through a link return to `/payment-complete`, which checks Paystack before it confirms the payment.
- **Restock:** the Restock page lists the exact units sold, and not returned to stock, that have not been restocked yet, at any stock level. A partial restock lowers the number. Extra stock does not count against later sales, and stock adjustments do not change it. Products low in stock are listed too. Receiving stock updates quantity and the exact latest unit cost without debiting money. Confirm an actual manual payment, or initiate a vendor payout. Payout initiation reserves funds; verified success marks paid. Verified failure/reversal releases the reservation. Legacy restocks retain their existing debits.
- **Expenses and approvals:** submit an expense, optionally with verified payee bank details. A manager/admin enters their PIN to deny, confirm manual payment, or approve and pay through Paystack. The PIN is checked server-side against the stored hash, with five attempts per 15-minute window. Accounts are debited and the expense is created once on approval.
- **Returns:** managers/admins select a POS sale item and quantity, record a reason, and choose whether units return to stock. The original price/cost allocations are reversed. Customer refunds are paid manually. Credit goods are returned from the credit sale itself: the value first lowers what the customer owes, and only money already paid above the new total is refunded. Goods from sales that were settled before migration v2 are returned on the Returns page.
- **Stock adjustments:** add/remove whole units with a reason. A reduction cannot exceed stock. Existing inventory edits change product details/prices; physical quantity changes use the adjustment page.
- **Reports:** date-filtered collected revenue, original costs, gross profit, credit receipts, bad debt, restock payments, refunds, stock movements, and top products. Current inventory, reserves, and outstanding balances include all dates. Dates use Lagos time. Legacy estimated and unknown costs are disclosed.
- **Audit:** database triggers record inserts, updates, and deletions, including RPC and webhook writes. The audit page is for managers and admins only. It shows each action once in plain words with its related changes, filters by date, staff and activity, and exports the matching events as CSV. It also lists sign-ins, wrong passwords, wrong PINs, and PIN blocks. The server tries a refused sign-in once more before it records a wrong password, so a made-up report is not listed. Only staff emails are listed, at most five times per person in 15 minutes; attempts made directly against Supabase are not listed. PIN hashes and full bank account numbers are omitted from audit payloads. The browser cannot write or delete audit records.
- **Password recovery:** `/forgot-password` sends a Supabase reset email; `/reset-password` validates the session and saves the new password. Configure the redirect URLs described in the deployment guide.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Vitest tests execute the full SQL migration chain in an isolated PostgreSQL engine (PGlite), including role/permission checks and financial invariants. UI and webhook tests mock external services; they do not move money. GitHub Actions runs these checks for pushes and pull requests. For an isolated local build while a dev server runs, set `NEXT_BUILD_DIR=.next-build npm run build`.

See [Vercel deployment](docs/vercel-deployment.md) for environment variables, auth redirects, webhooks, and the deployment smoke test.
