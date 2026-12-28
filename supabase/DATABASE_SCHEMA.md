# La Drizzle POS — database design

The PostgreSQL/Supabase migration `migrations/20261228000100_la_drizzle_pos_schema.sql` extends the existing core database. It is intentionally separate from the current React pages. **Do not apply it to the live database until the authentication and transactional API are integrated and the migration is tested on a staging copy.** The current UI uses a localStorage role switch and raw Supabase writes, which the new policies intentionally reject.

## Accounts and preparation terminals

- Admin = existing `owner` database role. Admins use Supabase Auth and are enrolled by a trusted bootstrap/invitation endpoint calling `pos_provision_admin`; there is no public endpoint granting the owner role.
- Staff = independent `staff_members` record with a unique code (`S01`, `S02`, …), name, status and optional contact and assignment information. The admin can insert a record with an automatic code or set a custom code. Self-registration becomes a `staff_registration_requests` record, not an active account, until approved.
- Staff do not need passwords or PINs. Staff enter their code **on an admin-paired device**. The device credential is provisioned once by `pos_pair_device`, and the backend calls `pos_start_session`. `pos_verify_session` rejects expired/revoked sessions, inactive devices, inactive staff and sessions whose code has changed. Sessions expire after 12 hours by default.
- Kitchen and bar devices are preparation terminals, not user account roles. They can receive a station session without a staff code. `pos_set_ticket_status` only accepts a verified matching station and transitions tickets to preparing/ready.
- Store device/session credentials securely on the authorized client or server. Only credential digests are retained in `pos_private`; never put a service-role key in the React client. The backend must independently rate-limit session requests, log failed login attempts without secrets, and call `pos_end_session` on logout. Admins can immediately revoke sessions using `pos_admin_revoke_session`. Code-only staff identification on a shared paired device does not prove the individual's identity; do not use it as strong authentication.

## Stored data and administrator visibility

| Module | Tables | What the Admin can view |
|---|---|---|
| Admin / settings | `profiles`, `user_roles`, `restaurant_settings` | Admin accounts, restaurant address, tax identifiers, receipt settings |
| Staff | `staff_members`, `staff_registration_requests`, `staff_shifts`, `staff_login_attempts` | Codes, approval records, active/inactive staff, shifts, login attempts |
| Authorized terminals | `pos_devices`, `pos_sessions` | Active devices, stations, staff attribution, session start/end/expiry; not secrets |
| Tables | `table_sections`, `tables`, `table_visits`, `reservations`, `table_transfers`, `table_requests` | Sections, seating, unique QR tokens, table occupation history, bookings, table changes and customer requests |
| Menu | `menu_categories`, `menu_items`, `menu_item_variants`, `menu_addons`, `promotions`, `tax_profiles`, `tax_rates` | Menu, prices, preparation station, peg/bottle sizes, discounts, availability, tax configuration |
| Orders | `orders`, `order_items`, `order_item_addons` | Staff/terminal, table, timestamps, item/variant/price snapshots, instructions, discounts and voids |
| Kitchen and bar | `preparation_tickets`, `preparation_ticket_items`, `preparation_events`, `order_ready_notifications` | KOT/BOT number, original submitted items, current status, modifications, readiness timestamps, notifications |
| Billing | `invoices`, `invoice_lines`, `invoice_adjustments`, `payments`, `refunds` | Consolidated/split bills, discounts, invoice tax snapshots, each payment method, transaction references and approved refunds |
| Cash and expenses | `cash_shifts`, `cash_movements`, `expenses`, `daily_closures` | Opening/closing cash, movements, expenses and daily closing snapshots |
| Inventory | `inventory_items`, `inventory_lots`, `recipe_components`, `stock_movements`, `stock_counts` | Ingredient quantities, recipes, consumption, wastage, stock adjustments and physical stock counts |
| Bar stock | `liquor_bottles`, `liquor_pours` | Bottle volumes, opening/closing status, individual pours and associated stock movements |
| Purchasing | `suppliers`, `purchase_orders`, `purchase_items` | Supplier details, purchases, costs, batches and expiry dates |
| Customers | `customers`, `customer_feedback`, `loyalty_ledger` | Customer details, feedback, order/invoice-linked loyalty changes |
| Integrations | `integration_orders`, `print_jobs` | Imported external orders, ticket/receipt print history and failures |
| Audit history | `pos_audit_log` | Before/after versions, action, timestamp, entity ID, Admin or verified session when attributed |

All listed public domain tables have Row Level Security. An authenticated Admin has a SELECT policy for every table. Anonymous users and legacy kitchen/staff Auth accounts have no broad table access; station and staff APIs must return only permitted records. Financial/history tables are not directly written from the browser. The audit trigger captures changes to public domain tables from the migration onward. Historical rows are not deleted, and new monetary records use fixed-point decimal amounts. Passwords, raw card details and authentication token hashes are not exposed through admin views.

## Entity relationships

```mermaid
erDiagram
  STAFF_MEMBERS ||--o{ POS_SESSIONS : uses
  POS_DEVICES ||--o{ POS_SESSIONS : hosts
  STAFF_MEMBERS ||--o{ ORDERS : takes
  TABLE_SECTIONS ||--o{ TABLES : contains
  TABLES ||--o{ TABLE_VISITS : hosts
  TABLE_VISITS ||--o{ ORDERS : groups
  ORDERS ||--o{ ORDER_ITEMS : contains
  MENU_CATEGORIES ||--o{ MENU_ITEMS : classifies
  MENU_ITEMS ||--o{ MENU_ITEM_VARIANTS : offers
  MENU_ITEMS ||--o{ ORDER_ITEMS : ordered_as
  ORDERS ||--o{ PREPARATION_TICKETS : generates
  PREPARATION_TICKETS ||--o{ PREPARATION_TICKET_ITEMS : contains
  ORDER_ITEMS ||--o{ PREPARATION_TICKET_ITEMS : routed_as
  PREPARATION_TICKETS ||--o{ PREPARATION_EVENTS : tracks
  TABLE_VISITS ||--o{ INVOICES : billed_as
  INVOICES ||--o{ INVOICE_LINES : contains
  ORDER_ITEMS ||--o{ INVOICE_LINES : allocated_to
  INVOICES ||--o{ PAYMENTS : settled_by
  PAYMENTS ||--o{ REFUNDS : reverses
  MENU_ITEMS ||--o{ RECIPE_COMPONENTS : consumes
  INVENTORY_ITEMS ||--o{ RECIPE_COMPONENTS : ingredient
  INVENTORY_ITEMS ||--o{ STOCK_MOVEMENTS : tracks
  SUPPLIERS ||--o{ PURCHASE_ORDERS : supplies
  PURCHASE_ORDERS ||--o{ PURCHASE_ITEMS : contains
  INVENTORY_ITEMS ||--o{ LIQUOR_BOTTLES : tracks
  LIQUOR_BOTTLES ||--o{ LIQUOR_POURS : records
```

## Core order flow

1. Admin creates menu items and explicitly defines whether each item goes to the kitchen or bar. Existing items explicitly marked `alcohol_vat` are routed to the bar; other preexisting items must be reviewed. No statutory tax rates have been assumed.
2. Verified staff selects a table and submits an order with their session ID. The database captures the staff code and item names, variants and prices. A single batch INSERT of order items automatically generates separate KOT and BOT tickets where appropriate. New batches create new tickets; snapshot details are retained even if current quantities or instructions later change.
3. Kitchen and bar terminals call the matching-station status RPC; item and ticket statuses, historical preparation events and ready notifications are persisted. Staff serving/closing orders and read acknowledgments require the corresponding trusted API.
4. One or more invoices can allocate quantities across order items; multiple payment rows represent split payment. Paid/void invoice status, refunds, stock movements and cash movements must be committed using server-side transactions. Never generate a new invoice/payment on retry without reusing the same idempotency key.
5. Stock movements represent signed quantities in grams, millilitres or individual units. Recipe-based deductions, bottle reconciliation and stock reversals must be built in the transaction API, not estimated in the browser.

## Admin reporting

Ready-to-query views: `daily_sales_summary` (gross billed, invoice count, discounts, taxes), `invoice_payment_summary` (payments and refunds), and `inventory_on_hand` (stock and low-stock alerts). Views use invoker security and inherit Admin-only RLS. The report date currently uses Asia/Kolkata. The dashboard still needs screens and filters for all underlying modules.

## Deployment and verification

1. Back up the live database and inspect its actual schema/migration history. Review all existing `owner` assignments before adopting them as verified Admins, since the old signup RPC allowed self-assignment of roles. The repository's two historical production-upgrade SQL files are empty; several old migration filenames share the version prefix `20260228`, and the old signup migration depends on the core migration. Resolve that history before using an automated fresh `supabase db reset`. Do not rename a migration already applied in production without reconciling its recorded version.
2. In a disposable Supabase/PostgreSQL 15+ environment, apply the original core migration (`20260228072730_02034f3f-2513-4eba-be02-b280d86f9eed.sql`) then the new POS migration. Do not install the insecure old signup RPC after this migration. Check any extra live-only tables and policies separately.
3. Run `tests/pos_schema_smoke.sql` as database owner in the disposable environment. It tests code-based session creation, token rejection, two-station ticket splitting, station isolation, readiness notifications, staff deactivation, audit records and restricted RPC/table grants. It rolls back its test data.
4. Implement the trusted API for registration, staff orders, station-specific reads, table QR requests, invoice settlement, refunds, stock deductions, logout, delegated push/realtime access and admin actions. Validate quantities, prices, tax snapshots, split allocations, payment/refund limits and movement signs in atomic transactions. For QR orders, enforce an active table visit, rate limits and staff validation before accepting a request. Store only non-sensitive payment references.
5. Change the UI to real Admin Auth and paired-device sessions, regenerate the generated Supabase TypeScript types, and connect every module to database reads/writes. Migrate known legacy price/sales records carefully; no historic ticket or payment facts are fabricated by this migration. Audit attribution for future service transactions must set `app.pos_actor_session` in the same transaction after verifying the session.
6. Test roles and permission boundaries with real Admin/anonymous/terminal clients and run concurrent settlement/retry and inventory tests before deploying.

The migration and rollback smoke-test script are locally authored; no live database changes or full PostgreSQL validation are claimed.
