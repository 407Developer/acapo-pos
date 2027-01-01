# Deploy Acapo to Vercel

Production URL: https://acapo-pos.vercel.app

Deployed under `kelvins-projects-7219662f/acapo-pos`. Paystack currently uses test keys.

## Project settings

Import `407Developer/acapo-pos` into Vercel. This repository's root is the Next.js app, so leave Root Directory at its default. If deploying from a parent monorepo, select `accountant-pos`. Choose the Next.js framework preset, Node.js 24.x, install command `npm ci`, and build command `npm run build`. Keep the default output directory and leave `NEXT_BUILD_DIR` unset on Vercel.

Use a separate Supabase project and Paystack test keys for Preview deployments. Do not point previews at the production financial database. GitHub Actions verifies lint, TypeScript, Vitest, and build before a production rollout.

## Separate CLI account for this project

Acapo uses the Vercel project `acapo-pos` under `kelvins-projects-7219662f`.
Its CLI login is stored separately in `$HOME/.config/vercel-acapo`. Pass that
profile and team explicitly so the machine's default Vercel account is never used:

```sh
env -u VERCEL_TOKEN npx --yes vercel@65.4.0 whoami \
  --global-config "$HOME/.config/vercel-acapo"

env -u VERCEL_TOKEN npx --yes vercel@65.4.0 deploy --prod \
  --project acapo-pos --scope kelvins-projects-7219662f \
  --global-config "$HOME/.config/vercel-acapo"
```

The `.vercelignore` file excludes local environment files and all local Next.js
build directories from source uploads. Production credentials are configured in
Vercel's environment settings, not uploaded as files.

## Environment variables

Configure these for each applicable Vercel environment, then redeploy:

| Variable                        | Visibility  | Purpose                                                                          |
| ------------------------------- | ----------- | -------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | Public      | Supabase project URL                                                             |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public      | Supabase browser key; access is controlled by v2 RLS                             |
| `SUPABASE_SERVICE_ROLE_KEY`     | Server only | Verified PIN/profile reads, team creation, approvals, and webhook reconciliation |
| `PAYSTACK_SECRET_KEY`           | Server only | Payment links, account verification, transfers, signed webhooks                  |

Never prefix secret keys with `NEXT_PUBLIC_`. The public Paystack key is not required for the hosted payment-link flow. `.env.example` contains placeholders only.

## Database and authentication

Apply the migration chain listed in README. For an existing database, apply every file after the last one it has, in order, up to the newest. Use the preflight and reconciliation notes in [migration-v2.md](migration-v2.md) before you apply v2 to existing data.

Migration v8 puts existing records in one organization with online payments on. A new installation starts with no organization. Register yours at `/signup`, then turn on online payments for the organization that owns the Paystack account. Find it by your own sign-in email, because anyone can register the same organization name:

```sql
UPDATE organizations SET online_payments=true WHERE id=(
  SELECT organization_id FROM user_profiles JOIN auth.users USING(id) WHERE email='you@example.com');
```

In Supabase Authentication → URL Configuration:

- Set Site URL to the production origin, `https://acapo-pos.vercel.app`.
- Add `https://acapo-pos.vercel.app/reset-password` to Redirect URLs.
- Add equivalent localhost/preview URLs only for environments that need them.
- Keep the recovery email template's confirmation URL so Supabase verifies the token and redirects to the reset page.
- Configure working SMTP for recovery emails. Keep the app's default Supabase implicit email flow; changing to PKCE requires a code-exchange callback.

Each organization registers itself on `/signup`, and its admin adds further users in Settings. The server creates every account, so public email signup in Supabase can stay off.

## Paystack

Set the webhook URL in Paystack to `https://acapo-pos.vercel.app/api/paystack/webhook`. Its handler verifies the raw-body SHA-512 signature, re-verifies transactions/transfers with Paystack, and applies idempotent database updates. It returns a non-2xx response on settlement failures so Paystack can retry.

Enable transfers on the Paystack account and configure the approval policy appropriate for server-initiated transfers. A transfer awaiting provider approval/OTP stays processing; finalize it in Paystack and use the webhook/status check to reconcile it. The app does not treat initiation alone as successful payment. Fees are separate expenses.

Use test keys to validate the flow before changing the production environment to live keys. API credentials alone are insufficient if the Paystack account has not been enabled/funded for transfers.

## Smoke test

1. Sign in as admin; confirm bottom navigation on a phone and sidebar on desktop.
2. Add two products, check out a cart, and verify one receipt and the exact stock/account changes.
3. Give stock on credit; record two partial receipts. Check remaining debt, payment history, and the final paid state.
4. Receive a restock. Verify accounts stay unchanged until manual payment or payout reservation. Confirm an order cannot be paid twice.
5. Submit an expense with a verified bank payee. Confirm a cashier cannot approve it; use a manager PIN and Paystack test mode. Check webhook success/failure/reversal handling.
6. Return a POS item and record a stock adjustment. Confirm excess returns and negative stock are rejected.
7. Check reports and audit events, including estimated cost disclosures for migrated data.
8. Request a password reset email, open its link, change the password, and sign in again. Check an expired link shows recovery guidance.

Inspect Vercel function logs and the Paystack dashboard for unresolved processing references. Do not repeat an uncertain payment with a new reference. Deploying the app does not apply SQL migrations automatically.

References: [Next.js on Vercel](https://vercel.com/docs/frameworks/full-stack/nextjs), [Supabase password recovery](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail), [Paystack transfers and references](https://paystack.com/docs/transfers/single-transfers/).
