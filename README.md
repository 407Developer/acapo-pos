# Jobon Ltd — POS Financial Controls System

Accounting POS for Jobon Ltd that tracks inventory, splits every sale across four protected
ledger accounts, enforces spending discipline with PIN-approved expenses, and reports on company
growth KPIs.

---

## 1. What the app does

Every sale is automatically split into four virtual ledger accounts:

| Account | Name | Purpose |
|---------|------|---------|
| `ACC_1` | Operating Vault (Gross Sales) | Total gross revenue received |
| `ACC_2A` | Stock Capital (Reorder Reserve) | Cost-price allocation, reserved for restocking |
| `ACC_2B` | Retained Profit (Company Growth) | Net profit after expense reserve |
| `ACC_3` | Expense Reserve (OpEx) | 20% of gross profit, only for approved expenses |

The split formula (per sale):

```
revenue   = sell_price × qty
cost      = cost_price × qty
profit    = revenue − cost
expense   = profit × 20%
retained  = profit − expense
```

- `ACC_1 += revenue`
- `ACC_2A += cost`
- `ACC_2B += retained`
- `ACC_3 += expense`

If an expense exceeds the `ACC_3` balance, the shortage is borrowed from `ACC_2B` and the
expense is flagged as a loan (`is_loan_from_acc2b = true`).

> The four accounts are **virtual accounting buckets**, not separate bank accounts. Real money
> sits in one business bank account (e.g. Kuda Business); the buckets tell you how that money is
> earmarked so restocking funds never get spent on miscellaneous costs.

---

## 2. Tech stack

- **Next.js 16** (App Router, Turbopack) + TypeScript
- **Tailwind CSS v4**
- **Supabase** (Postgres, Row Level Security, Auth, RPC functions)
- **jsPDF** for receipts
- **bcryptjs** for PIN hashing
- **lucide-react** icons

---

## 3. Project structure

```
src/
├── app/
│   ├── api/
│   │   ├── setup-pin/route.ts      # Hash + save a user's 4-digit approval PIN
│   │   └── verify-pin/route.ts     # Verify a PIN against its bcrypt hash
│   ├── approvals/page.tsx          # Approval queue (PIN required to approve)
│   ├── expenses/page.tsx           # Record expenses (ACC_3 with ACC_2B fallback)
│   ├── history/page.tsx            # Purchases grouped by date + customer
│   ├── inventory/page.tsx          # Add / edit / delete products
│   ├── login/page.tsx              # Email + password login
│   ├── pos/page.tsx                # Checkout + PDF receipt
│   ├── reports/page.tsx            # KPI dashboard
│   ├── settings/page.tsx           # Team management (create users, assign roles/PIN)
│   ├── signup/page.tsx             # Create an account
│   ├── layout.tsx                  # Root layout (wraps app in Sidebar auth guard)
│   └── page.tsx                    # Dashboard overview
├── components/
│   ├── PinVerify.tsx               # PIN entry modal
│   └── Sidebar.tsx                 # Nav + client-side auth guard
└── lib/
    ├── receipt.ts                  # PDF receipt generator
    ├── supabase.ts                 # Browser Supabase client
    └── supabase-temp.ts            # Non-persistent client (for creating users)
```

---

## 4. Database setup

Run these SQL files in **Supabase → SQL Editor**, in order:

1. `supabase-migration.sql` — transactions + customer tracking
2. `supabase-migration-auth.sql` — users, roles, PINs, approval requests
3. `supabase-migration-credit.sql` — credit sales, settlement, write-off
4. `supabase-migration-restock.sql` — vendors, restocking, stock movement ledger

The original tables/functions (`products`, `accounts`, `ledger_entries`, `expenses`,
`process_checkout`, `record_expense_entry`) come from the initial setup script.

### Required RLS policies

For the current MVP the app uses the anon key with permissive policies. **This is not
production-safe** — tighten before going live (see section 9).

```sql
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow anon full access" ON user_profiles FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow anon full access" ON approval_requests FOR ALL USING (true) WITH CHECK (true);
```

---

## 5. Authentication

- Supabase Auth, email + password.
- Session persists per device; log in from phone, tablet, or laptop independently.
- `Sidebar.tsx` guards all app routes client-side and redirects unauthenticated users to `/login`.
- **For quick testing:** in Supabase → Authentication → Sign In / Providers → Email, turn
  **off “Confirm email”** so new accounts can sign in immediately. Otherwise users must confirm
  by email first.

### Creating the first user

1. Open `http://localhost:3000/signup`.
2. Enter name, email, password, role (`admin`), and a 4-digit PIN.
3. Submit → you are signed in and taken to the dashboard.

> If you enabled email confirmation, the account is created but you must confirm before login.

### Adding more users

Settings → **Add Team Member**: name, email, password, role, 4-digit PIN → Create User.
Uses a non-persistent Supabase client so the admin's own session is never replaced.

---

## 6. Roles and PIN approvals

| Role | Sales | Record expenses | Approve | Manage users |
|------|:-----:|:---------------:|:-------:|:------------:|
| Cashier | ✅ | ✅ | ❌ | ❌ |
| Manager | ✅ | ✅ | ✅ | ❌ |
| Admin | ✅ | ✅ | ✅ | ✅ |

Pins are stored as **bcrypt hashes** in `user_profiles.pin_hash`; the plain PIN never leaves the
browser. Verification happens server-side in `/api/verify-pin`.

Approval flow: an expense/withdrawal creates a row in `approval_requests` with
`status = 'pending'` → a manager/admin opens **Approvals** → taps **Approve** → enters their PIN
→ the request is marked `approved` with `approved_by` and `resolved_at`.

This mirrors a bank-style authorization step and is the integration point for Kuda: once the
Kuda Business API is connected, an approved request will trigger the actual transfer.

---

## 7. Pages

- **Dashboard** — four account balances, today's sales/count, retained profit, recent transactions.
- **POS Checkout** — customer name + product + qty → `process_checkout` RPC → auto-download PDF receipt.
- **Inventory** — full CRUD on products, low-stock highlighting (< 5 units).
- **Vendors** — supplier records with bank code, account number and verified account name, ready
  for Paystack payouts.
- **Restock** — restock-needed list, record restocks (sets cost price to the exact new unit price,
  optional new selling price to protect margin), pay vendors via Paystack, and a stock movement
  ledger of everything taken out or added. See section 7b.
- **History** — purchases grouped by date, then by customer transaction (who bought what).
- **Credit Sales** — give goods on credit; track outstanding debtors, mark paid (books the sale into
  the four accounts) or write off as bad debt. See section 7a.
- **Expenses** — record expenses; shows loan flags when ACC_3 is short.
- **Approvals** — pending queue with PIN gate, plus resolved history.
- **Reports** — revenue, gross/retained profit, expense reserve, profit margin, expense ratio,
  inventory value, average transaction, top products, low-stock alerts, monthly revenue bars.
- **Settings** — create team members, assign roles and PINs.

---

## 7a. Credit sales (debtors)

When you release goods before payment:

1. Go to **Credit Sales** → enter customer, product, quantity, optional due date and notes.
2. **Record Credit Sale** (`record_credit_sale`):
   - stock is reduced immediately (goods have left the shop)
   - a `credit_sales` row is created with status `outstanding`
   - **no money is added to the accounts yet**
3. When the customer pays → **Mark Paid** (`settle_credit_sale`):
   - books a normal transaction (so it appears in History and Reports)
   - splits the revenue across ACC_1 / ACC_2A / ACC_2B / ACC_3 exactly like a cash sale
   - status becomes `paid`
4. If the customer never pays → **Write Off** (`write_off_credit_sale`):
   - status becomes `written_off` with a reason
   - counted as bad debt in the Credit Sales summary and dashboard

The dashboard shows **Outstanding Credit** at a glance.

---

## 7b. Restocking and the stock ledger

Every stock change is written to `stock_movements`:

- `sale` and `credit_sale` — negative change (goods left the shop), written automatically by
  triggers on `transaction_items` and `credit_sales`.
- `restock` — positive change, written by `record_restock`.

**Recording a restock** (`record_restock`):

1. Enter vendor, product, quantity and the **total amount the vendor is asking**.
2. The app computes `unit_cost = total / quantity` and sets the product **cost price to that exact
   figure**.
3. Optionally set a new **selling price**; the form shows the current margin and a one-click
   "keep margin" suggestion so inflation does not silently erode profit.
4. Stock increases immediately.
5. Money leaves **ACC_2A (Stock Capital)**. If ACC_2A is short, the difference is borrowed from
   ACC_2B and flagged on the restock row.
6. A `restock_orders` row records the vendor, old/new cost, old/new sell price, and payment status.

**Paying the vendor:** restock rows with a vendor that has a saved account number show a
**Pay Vendor** button. This creates a Paystack transfer recipient (cached on the vendor) and
initiates a transfer for the restock total. The order's `payment_status` and Paystack reference are
stored. In test mode this uses test balance; with a live account it moves real money.

**Restock-needed list** ranks products by units sold in the last 30 days and flags low stock
(≤ 10 units), so you know what to buy next.

> Cost price is the exact latest price you paid (your choice), not a weighted average. Profit is
> therefore measured against your current capital.

---

## 8. KPIs tracked

| KPI | Formula |
|-----|---------|
| Profit margin | (Revenue − Inventory cost) / Revenue |
| Expense ratio | Total expenses / Total revenue |
| Inventory value | Σ cost_price × stock_quantity |
| Average transaction | Revenue / Transaction count |
| Top products | Ranked by revenue |
| Low stock | Products with stock < 5 |
| Monthly revenue | Revenue grouped by month |

---

## 9. Security notes / before production

- Replace the permissive `anon` RLS policies with role-based policies (e.g. only authenticated
  users read; only admins write `user_profiles`).
- Move PIN hashing/verification fully server-side (never trust a client-supplied hash).
- Disable public sign-up once the team is onboarded — switch `/signup` to invite-only.
- Use the Supabase **service role key only on the server** for admin user creation.
- Add rate limiting on `/api/verify-pin` (PINs are only 4 digits → 10,000 combinations).
- Enable email confirmation / MFA for admin accounts in production.

---

## 9a. Linking to Kuda (Business API)

Kuda does not expose a general public API for individuals. To connect, you need a **Kuda Business**
account with **API access**:

1. **Business account + CAC** — Kuda for Business requires a registered company (CAC certificate,
   TIN, business bank statement). Your CAC registration is the prerequisite.
2. **Request API access** — apply through Kuda for Business / their partner/developer channel and
   get credentials (client ID / secret, or API key) plus the sandbox base URL.
3. **Virtual collection account** — create a dedicated virtual account per customer (or one for the
   business) so incoming transfers are attributed automatically. Kuda's collections API returns a
   virtual account number tied to a reference.
4. **Webhooks** — register a webhook endpoint so Kuda notifies your app on each credit
   (e.g. `POST /api/kuda/webhook`). Verify the signature, match the reference to a sale or a
   credit-sale invoice, then call `settle_credit_sale`.
5. **Payouts / transfers** — for approved expenses, call Kuda's transfer endpoint from
   `/api/approve` after the PIN check. The approval flow in this app is already the correct hook
   point: approve → PIN verified → trigger transfer → store the Kuda reference.

Until API access is granted, the flow is manual: approve in the app, then pay from the Kuda app.
The ledger split still works because it is independent of the bank.

> If Kuda's API access is slow, **Paystack / Flutterwave / Korapay** offer ready-made virtual
> accounts and webhooks for Nigerian businesses and can be swapped in behind the same webhook
> endpoint.

---

## 9b. Paystack (implemented, test mode)

The app ships with Paystack endpoints:

- `src/lib/paystack.ts` — server helpers (verify signature, customer, virtual account,
  initialize transaction, verify, recipient, transfer).
- `POST /api/paystack/payment-link` — body `{ credit_sale_id, email?, callback_url? }` returns
  `{ authorization_url, reference }`. Reference format `credit_<credit_sale_id>_<timestamp>`.
- `POST /api/paystack/virtual-account` — body `{ email, first_name?, last_name?, phone? }` creates
  a customer + dedicated virtual account.
- `POST /api/paystack/webhook` — verifies `x-paystack-signature`, and on `charge.success`
  re-verifies the charge, then calls `settle_credit_sale` when the amount matches.

**Credit Sales page:** each outstanding row has a **Pay Link** button that creates a Paystack
checkout URL, copies it to the clipboard and shows it. The customer pays; the webhook settles the
sale automatically.

### Setup checklist
1. Add `PAYSTACK_SECRET_KEY` and `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` to `.env.local`, restart dev.
2. Expose localhost: `ngrok http 3000`, copy the https URL.
3. Paystack → Settings → API Keys & Webhooks → Webhook URL =
   `https://<ngrok-url>/api/paystack/webhook`.
4. Enable Dedicated Virtual Accounts on the Paystack account (if you want DVA).
5. Test card: `4084 0840 8408 4081`, any future expiry, CVV `408`, PIN `0000`, OTP `123456`.

> Payouts/transfers need a recipient bank + account number, which the approvals table does not
> store yet. Add those fields before wiring `initiateTransfer` to approved expenses.

---

## 10. Roadmap

- **Phase 2 (done here):** auth, roles, PIN approvals, PDF receipts, KPI reports.
- **Phase 3:** Kuda Business API — collection accounts, webhooks, real transfers on approval.
- **Phase 4:** Bluetooth thermal printer (ESC/POS) for physical receipts.

---

## 11. Running locally

```bash
npm install
npm run dev      # http://localhost:3000
npm run lint
npm run build
```

`.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
PAYSTACK_SECRET_KEY=sk_test_...
NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY=pk_test_...
```
