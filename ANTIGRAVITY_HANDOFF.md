# La Drizzle POS | Antigravity implementation brief

Open the existing la-drizzle-pos repository. Finish the React frontend and connect it to a persistent backend. Implement and test working flows, including error recovery. Preserve existing uncommitted changes. Use this file as the scope and supabase/DATABASE_SCHEMA.md as the table map. Record what's actually tested and any remaining blockers.

## Where development stopped

- Existing Vite + React + TypeScript, Tailwind, shadcn/ui, Lucide, React Query, Zustand and Supabase client. Read src/App.tsx, src/pages, src/components/staff, src/components/kds, src/components/OrderReadyNotification.tsx, src/hooks/useAuth.ts, src/lib and src/integrations/supabase.
- Existing screens include Login, Signup, Staff, Billing, KDS and Bar. Login trusts a localStorage role and useAuth creates a fake identity. ProtectedRoute is not wired into the routes. Signup still calls an unsafe role-selection RPC. The old billing flow updates orders directly and can report success without verifying settlement. Replace these flows.
- The proposed migration supabase/migrations/20261228000100_la_drizzle_pos_schema.sql extends six existing public tables with 48 public tables, two private credential tables, 14 functions and three views. Only static checks ran. No confirmed live migration, running trusted API, SQLite server, production authentication or end-to-end test. Some UI already exists, so inspect it before replacing anything.
- server/menu.json is a local export of 133 seed entries in [name, category, priceInPaise, suggestedStation] format. Divide by 100 for existing decimal rupee columns. Confirm prices, taxes, bar assignments and serving measures with the restaurant. server/qr contains an unused CommonJS QR encoder with license. Neither file is a running backend. Do not run scripts/seed-menu.ts against real data. It deletes orders and menu data. Use an optional, non-destructive, idempotent import with preview and duplicate checks.
- Existing changes include .env, POS pages, CSS and ticket components. Keep secrets out of commits, screenshots and logs. The local .env URL matches the client fallback but differs from supabase/config.toml. Confirm the intended project in Supabase before linking or pushing anything. Remove the hardcoded client fallback and debug key logging. No database or service-role credential was available in the inspected environment. Package downloads failed here. Do not assume these restrictions exist on another machine.

## Decisions already made

1. Only Admin and Staff are account types. Keep owner as the internal mapping for Admin. No cashier, manager, kitchen or bartender account options. Admin inherits all cashier and manager functions, Staff can take orders and settle bills. Kitchen and Bar are separately paired displays.
2. Admin uses email/password via Supabase Auth, verified initial setup or invitation, password recovery, logout and revocation. Never allow public role selection or self-promotion. Review old owner assignments before trusting them.
3. Admin can directly create staff, assign unique codes such as S01, S02, S100 or an approved custom code, change codes, activate/deactivate and view shifts and order history. Self-registration requests stay pending until approved. Never allow staff applicants to approve themselves.
4. Staff enter only their code on an authorized device. No staff PIN, email or password. A code identifies the employee on that device and is easy to share. Pairing, rate limits, revocation and logs are essential. No admin privileges from a staff code.
5. Persist every business action. Admin can inspect all business records, including corrections and inactive records. Keep authentication secrets, raw payment credentials and device token hashes out of the admin UI and audit payloads. Historical prices and taxes must survive menu edits. Preserve original transactions and issue corrections with reasons.
6. Initial design assumes one outlet with INR and Asia/Kolkata. Keep outlet settings configurable. Treat multi-outlet support as a later schema change. Confirm tax rules and invoice details before real billing. The existing hardcoded 5% calculation is unsuitable as a universal rate.

## Build order and technical requirements

### 1. Database and trusted backend

- Use Supabase PostgreSQL as primary storage. Use server-side functions, e.g. Supabase Edge Functions plus transactional PostgreSQL RPCs. Never place elevated keys in VITE_* variables. Do not maintain a second unsynchronized source of truth.
- Verify Node, npm, Supabase CLI and Docker for a local Supabase stack, or use a disposable staging project. Back up the intended database before migration. Compare remote migration history and actual columns, policies and functions. Several legacy migrations share 20260228, two are empty and the signup script depends on core. For a clean disposable test apply 20260228072730_02034f3f-2513-4eba-be02-b280d86f9eed.sql then the new POS migration. Reconcile existing history separately. Review replacement RLS policies and the removal of signup_with_role. Do not deploy them ahead of updated clients.
- Run supabase/tests/pos_schema_smoke.sql on staging, fix failures, add role-based tests and regenerate src/integrations/supabase/types.ts from the tested schema. Replace stale interfaces and unchecked casts. Existing Auth roles for kitchen/bar must grant no terminal access.
- Use pos_provision_admin only behind trusted enrollment. Use pos_pair_device for admin pairing, pos_start_session, pos_verify_session, pos_end_session and pos_admin_revoke_session for terminals. The migration defaults to 12-hour sessions. Deliver secrets securely, revoke on device suspension or code changes, record failed attempts separately from rolled-back transactions and set app.pos_actor_session transaction-locally after verification. Provide device listing, pairing, expiry, sign-out and re-pairing screens.
- Build scoped backend operations for registration/approval, menu/table reads, table visit open/transfer/merge, transactional order submission and edits, station queues, ticket updates, ready alerts, serving, guest QR requests, billing, payments, refunds, inventory, cash closing, reports and exports. Validate identity and permissions server-side on every call. Return only matching station data. Use pos_set_ticket_status for station updates. Supabase admin-only RLS will reject current raw client writes. Use authenticated, scoped realtime channels or verified polling for terminals with reconnection and cache invalidation.
- Use database transactions, row locks, unique retry keys and fixed-point arithmetic. Calculate totals from trusted stored prices, modifiers, effective tax profiles and approved discounts. Persist line snapshots and receipt details. Reject duplicate payments, over-refunds, over-allocation of split items, invalid quantities, cross-table requests and mismatched variants. Never trust client totals. Surface failures and allow retries without duplicates.
- Batch insert order items once per round. Existing triggers generate KOT and BOT and ready notifications. Do not double-create them. Add consistency for amended quantities, cancellations, re-fires, parent order status and staff serving. Derive live preparation details from current items while retaining original snapshots. Test simultaneous kitchen and bar updates. Never free a table with another outstanding order or bill.
- Keep backup/restore instructions and test recovery. Enforce a retention policy for personal information. Treat offline mode as explicit functionality with a durable queue, reconciliation, conflict handling and visible state. Avoid silently confirming payments during outages.

### 2. Complete responsive frontend

Use a consistent La Drizzle identity across all pages. Suggested visual direction is warm ivory surfaces, charcoal navigation, dark green primary controls and restrained amber highlights. Use legible typography, tabular amounts, strong contrast and clear status labels alongside colour. Favor fast workflows, generous touch targets, keyboard shortcuts, meaningful empty states and accessible dialogs. Test phones, tablets and desktops. Avoid decorative dashboards with fake metrics.

| Screen | Required actions and data |
| --- | --- |
| Access | Admin login, registration/invite, reset, staff code keypad, staff application, pending status, device pairing and session expiry |
| Admin overview | Today's sales, bills, average bill, active tables, outstanding bills, food vs bar, payment mix, low stock and recent events. Drill into actual records by date |
| Staff POS | Select section and table, search menu, filter categories, choose variant, quantity, extras and notes, edit cart, send order, view prior rounds and running bill. Desktop split view and mobile cart drawer |
| Floor | Configure areas, numbers, labels, capacity and assigned waiter. Show available, reserved, occupied, preparing, ready and bill pending with elapsed time and totals. Seat guests, reserve, move, merge and release |
| Kitchen and Bar | Separate full-screen queues, ticket/table numbers, original staff, quantity, instructions, timers, overdue alerts, optional sound, preparing/ready, changes and cancellations, completed history. Staff acknowledge and mark served |
| Guest QR | Generate, rotate, download and print a distinct QR per table. Open a mobile menu with prices, variants, images, dietary filters, allergens, sold-out status, order/reorder, call waiter, request bill, feedback and order tracking. Require active visit and staff approval, validate age for alcohol. Never expose other visits or staff data |
| Menu | Admin add/edit/archive items, categories, variants, sizes, add-ons, prices, routing, images, descriptions, availability, combo and time-based offers, separate tax rules and import preview |
| Billing | Dine-in, takeaway, delivery, held orders, repeat rounds, tabs, split by person/item/amount, combine tables, discounts, coupons, complimentary items, voids, round-off, authorized refunds and searchable invoice history |
| Checkout | Cash, UPI, card, split tender, partial/credit payments, change, tips, receipt preview, print/reprint, 58/80 mm layouts, PDF, configurable logo and invoice numbering. Distinguish manual tender recording from provider-confirmed payments |
| Staff and devices | Register/approve staff, assign codes, disable and revoke, view attendance, shifts, login activity, staff sales and ticket history. Manage paired devices and active sessions |
| Inventory and bar | Ingredients in g/ml/each, variants and recipes, supplier purchases, receipts, lots, expiry, stock counts, transfers, wastage, spillage, low-stock alerts, costs, opening/closing bottles and peg-wise consumption. Deduct once per defined event and record reversals |
| Accounts | Opening and closing cash, deposits, withdrawals, expenses, declared vs expected cash, reconciliation and immutable daily closing reports |
| Customers | Optional contact details, consent, visit and purchase history, loyalty points, offers and feedback |
| Reports and audit | Daily/monthly/custom range, tax, tenders, sales, best sellers, discounts, voids, refunds, staff, prep times, expenses, inventory, gross margin estimates, CSV/Excel/PDF. Show before/after, actor, table, ticket, invoice, reason and timestamps |
| Settings | Restaurant identity, timezone, invoice fields, tax rates and effective dates, device and printer mapping, station routing, backup and integration status |

Build a searchable, paginated Admin records explorer covering the complete public table list in supabase/DATABASE_SCHEMA.md. Use readable joins and links to detail screens. Restrict the explorer to a server-side allowlist and Admin access. Do not expose arbitrary SQL or blanket record deletion. Derive reports from settled data and show gross billed, net collections, refunds and outstanding separately.

### 3. External dependencies and extensions

- Restaurant inputs include approved menu/price list, tax breakdown, invoice identifiers, address, logo, sections, table counts, staff list, receipt format, printer models, opening stock and recipes. Let Admin configure these on screen. Label demo data clearly and keep it separate from production.
- A public HTTPS domain is required for guest QR links outside the restaurant network. Use an actual payment provider and verified callbacks for automated UPI/card confirmation. Keep manual payments available when integrations are absent.
- Physical thermal printing requires tested printer drivers or a local print bridge. Provide browser print fallback and a retryable print queue. Email, WhatsApp receipts and delivery aggregators require approved provider credentials. Surface unconfigured integrations clearly.
- Later extensions include Swiggy/Zomato and direct online ordering, multi-outlet administration, loyalty campaigns, gift cards, advanced reservations and offline multi-terminal reconciliation. Add migrations where the current schema lacks supporting fields or constraints.

## Acceptance tests before claiming completion

- [ ] Fresh staging setup and upgrade from populated data both succeed. Existing orders remain readable. Smoke test, npm run build, npm run lint, npx tsc -p tsconfig.app.json --noEmit and npm test pass or remaining failures are documented.
- [ ] Admin creates S01 and approves S02. Unpaired device and invalid codes fail. Active S01 signs in without PIN. Deactivation revokes access. Staff cannot access admin records by URL or direct API.
- [ ] Admin adds food and drink, sets routing and table QR. Scan on a phone. A guest request only reaches preparation after acceptance. A previous visit cannot submit to the next visit.
- [ ] S01 orders two ₹150 dishes and one ₹200 drink with zero tax for this test. One KOT and one BOT appear on their own terminals. Bar cannot change kitchen tickets. Each ready event alerts staff once. A second round produces only new tickets.
- [ ] Original ₹500 order stays ₹500 after menu changes. Record ₹200 cash and ₹300 UPI, verify one invoice, two payment rows, no duplicate charge on retry, a correct receipt and correct daily totals. Test partial refunds, discount approvals, concurrent cashiers and invalid split amounts separately.
- [ ] A 750 ml bottle with two 60 ml pours leaves 630 ml. Retry never double-deducts. Voids, prepared wastage and stock adjustments remain traceable.
- [ ] Reload/restart and verify orders, status changes, table history, receipts, payments, refunds, staff attribution and audit events persist. Check privacy, backup restoration, print failures and network recovery.
- [ ] Test responsive UI on desktop, tablet and phone with at least three separate sessions. Deliver setup notes, environment variable names without values, migration order, test output and known limitations. Do not claim deployment or integration without evidence.
