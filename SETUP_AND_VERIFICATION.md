# La Drizzle POS — Setup, Migration & Verification Notes

## Live Deployment Status (Completed)

- **Supabase Project**: `ejrzdkkpjwmmlebtathq` (`la-drizzle-pos`, `ap-southeast-1`, PostgreSQL `17.6.1.084`, `ACTIVE_HEALTHY`)
- **`supabase/config.toml`**: Updated to `project_id = "ejrzdkkpjwmmlebtathq"` and linked.
- **Additive Migrations Applied**:
  - `20261228000100_la_drizzle_pos_schema.sql` → applied cleanly
  - `20261228000200_la_drizzle_transactional_rpcs.sql` → applied cleanly
- **Existing Data Preserved**: 12 tables (with 12 unique QR tokens), 133 menu items (30 bar, 103 kitchen), 20 orders, 45 order items, 7 profiles, 3 user_roles. Pre-migration JSON backup stored outside git under conversation scratch.
- **Rollback Smoke Test**: `supabase/tests/pos_schema_smoke.sql` → PASSED on live production database.
- **Edge Function Deployed**: `pos-api` live at `https://ejrzdkkpjwmmlebtathq.supabase.co/functions/v1/pos-api` (health, CORS, real Table 1 Guest QR menu, invalid QR 404, unpaired login 401, unauthenticated terminal 401, and anon RLS 401 on `invoices`, `staff_members`, `pos_audit_log` all verified live).
- **Existing Admin Role**: `owner@ladrizzle.com` already holds `role = 'owner'` in `public.user_roles`. Review existing `user_roles` (`staff`/`kitchen` legacy Auth rows no longer grant terminal access).

## Architecture Summary

- **Frontend**: Vite + React 18 + TypeScript + Tailwind CSS + shadcn/ui + React Query + Zustand + Recharts + `qrcode` + `jsPDF` + `xlsx`
- **Database**: Supabase PostgreSQL (54 public domain tables + 2 `pos_private` credential digest tables + 3 invoker-security reporting views + transactional RPCs + append-only `pos_audit_log`)
- **Trusted Backend API**: Supabase Edge Function `supabase/functions/pos-api/index.ts` (enforces paired device credentials, code-only staff sessions, strict KDS/BDS station isolation, guest QR active-visit isolation, rate limiting, failed-login persistence, and realtime broadcast hints)
- **Roles**: Strictly **Admin** (`owner` in `user_roles` via Supabase Auth email/password) and **Staff** (code-only sign-in e.g. `S01` on admin-paired devices — no PIN or password). **Kitchen** and **Bar** are separately paired preparation display terminals, never user account roles.

## Environment Variable Names (no secret values)

### Frontend (`.env`)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

*(Note: Never place `SUPABASE_SERVICE_ROLE_KEY` or `POS_BOOTSTRAP_SECRET` in any `VITE_*` variable.)*

### Supabase Edge Function Secrets (`supabase secrets set`)
- `SUPABASE_URL` (auto-provided by Supabase)
- `SUPABASE_ANON_KEY` (auto-provided by Supabase)
- `SUPABASE_SERVICE_ROLE_KEY` (auto-provided by Supabase)
- `POS_BOOTSTRAP_SECRET` (optional one-time secret for initial `admin/bootstrap` call only — unset after enrolling the first Admin)

## Database Migration Order

> **IMPORTANT**: Confirm the intended Supabase project before linking or pushing.
> The local `.env` points to `ejrzdkkpjwmmlebtathq`, while `supabase/config.toml` has `inasftwnrmaobuhpidan`.

1. Back up the live database before running any migration.
2. Review existing `public.user_roles` rows where `role = 'owner'` before trusting them (the legacy `signup_with_role` RPC allowed self-selected roles).
3. On a **clean disposable staging database**, apply in order:
   1. `supabase/migrations/20260228072730_02034f3f-2513-4eba-be02-b280d86f9eed.sql`
   2. `supabase/migrations/20261228000100_la_drizzle_pos_schema.sql`
   3. `supabase/migrations/20261228000200_la_drizzle_transactional_rpcs.sql`
4. On the **existing populated live database** (where legacy columns like `orders.discount_type`, `order_items.unit_price`, `menu_items.tax_type` already exist), apply **only** `20261228000100_la_drizzle_pos_schema.sql` and `20261228000200_la_drizzle_transactional_rpcs.sql` after backing up and verifying on a staging clone (both use `ADD COLUMN IF NOT EXISTS` and preserve existing orders and menu rows).
5. Deploy the Edge Function:
   ```bash
   npx supabase functions deploy pos-api --no-verify-jwt
   ```
   *(JWT verification is handled explicitly inside `pos-api` so code-only staff devices, paired KDS/BDS terminals, and Guest QR links work while Admin endpoints strictly verify Supabase Auth JWT + `user_roles = 'owner'`.)*
6. Enroll the first Admin user via Supabase Auth Dashboard, then call `pos_provision_admin('<user_uuid>')` (or `POST /functions/v1/pos-api/admin/bootstrap` with `POS_BOOTSTRAP_SECRET`).
7. Do **not** run `scripts/seed-menu.ts` against real data — it deletes orders and menu items. Use **Admin → Menu & Taxes → Safe Import Preview** to import CSV or `server/menu.json` non-destructively with duplicate checks.

## Verification Performed Locally

- **Real PostgreSQL Engine (PGlite)**: `node scripts/verify-db-migrations.mjs`
  - Applied all 3 migrations cleanly
  - Executed `supabase/tests/pos_schema_smoke.sql` → PASSED
  - Verified Admin create S01, pending request → approve S02, unpaired device & invalid code rejection, code-only S01 sign-in with auto shift creation
  - Verified 2 × ₹150 food + 1 × ₹200 drink (zero tax) splits into 1 KOT + 1 BOT, idempotent retry prevents duplicates, Bar cannot modify Kitchen ticket, ready notifications created once per ticket, round 2 produces only new KOT
  - Verified original ₹500 order survives menu price edit to ₹999
  - Verified split payment (₹200 Cash + ₹300 UPI) produces 1 invoice + 2 payment rows, idempotent retry prevents double charge, over-allocation blocked, table stays open while round 2 is active
  - Verified partial refund (₹50) succeeds & over-refund (₹200 on ₹200 payment) blocked
  - Verified Guest QR alcohol age confirmation requirement, pending staff approval (never bypasses to KOT/BOT), and cross-table request rejection
  - Verified 750ml liquor bottle with two 60ml pours leaves 630ml (retry does not double-deduct)
  - Verified staff deactivation immediately revokes active terminal session
  - Verified live `pos_admin_analytics`, allowlisted 54-table explorer (rejects `device_credentials`), non-admin & anonymous RLS blocks (`SET ROLE anon`)
- **Frontend Validation**: Run `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm test`, `npm run build` (results recorded in session summary).

## Known Limitations / External Inputs Required

1. **Live Supabase Migration & Edge Function Deployment**: Local environment has only `VITE_SUPABASE_PUBLISHABLE_KEY` (no service-role key, DB password, or confirmed live project target between `ejrzdkkpjwmmlebtathq` and `inasftwnrmaobuhpidan`). Migrations and `pos-api` Edge Function must be pushed to the chosen project once confirmed.
2. **Restaurant Configuration Inputs**: Configure address, GSTIN, FSSAI, licence number, invoice prefix, tax profiles/rates (no universal 5% rate is assumed), table sections, opening stock, and recipes in Admin.
3. **Public HTTPS Domain**: Required for guests outside the restaurant network to open `/q/:qrToken` QR links.
4. **Payment Gateways, Thermal Printer Bridge & Aggregators**: Automated UPI/card confirmation webhooks, ESC/POS direct thermal printer drivers, WhatsApp/email receipts, and Swiggy/Zomato integrations require external provider credentials. Manual tender recording and browser 58mm/80mm/A4 PDF print fallback work out of the box.
