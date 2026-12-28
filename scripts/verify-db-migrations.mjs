/**
 * End-to-end PostgreSQL migration & business workflow verification using PGlite (real PG engine).
 * Run with: node scripts/verify-db-migrations.mjs
 * Requires @electric-sql/pglite installed (e.g. npm install --no-save @electric-sql/pglite).
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const ROOT = process.cwd();
const readSql = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

async function main() {
  const db = new PGlite();
  console.log('1. Booting PGlite (real PostgreSQL engine) & creating Supabase auth stubs...');

  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $$;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text UNIQUE,
      raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT now()
    );

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user::text);
    $$;

    CREATE PUBLICATION supabase_realtime;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  `);

  console.log('2. Applying base migration...');
  await db.exec(readSql('supabase/migrations/20260228072730_02034f3f-2513-4eba-be02-b280d86f9eed.sql'));

  console.log('3. Applying POS schema migration (20261228000100)...');
  await db.exec(readSql('supabase/migrations/20261228000100_la_drizzle_pos_schema.sql'));

  console.log('4. Applying transactional RPCs migration (20261228000200)...');
  await db.exec(readSql('supabase/migrations/20261228000200_la_drizzle_transactional_rpcs.sql'));

  console.log('5. Running supabase/tests/pos_schema_smoke.sql...');
  await db.exec(readSql('supabase/tests/pos_schema_smoke.sql'));
  console.log('   ✓ pos_schema_smoke.sql PASSED');

  // Helper to simulate auth contexts
  async function asAdmin(uid) {
    await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub', '${uid}', false), set_config('request.jwt.claim.role', 'authenticated', false);`);
  }
  async function asService() {
    await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', 'service_role', false);`);
  }
  async function asAnon() {
    await db.exec(`SELECT set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', 'anon', false); SET ROLE anon;`);
  }
  async function expectFail(label, fn) {
    let failed = false;
    try { await fn(); } catch { failed = true; }
    assert.equal(failed, true, `Expected failure: ${label}`);
    console.log(`   ✓ Blocked as expected: ${label}`);
  }

  console.log('6. Testing Admin provisioning, Staff S01/S02, Device Pairing & Sessions...');
  await asService();
  const { rows: [adminUser] } = await db.query(
    `INSERT INTO auth.users(email, raw_user_meta_data) VALUES ('admin@ladrizzle.test', '{"full_name":"Admin Owner"}'::jsonb) RETURNING id;`
  );
  await db.query(`SELECT public.pos_provision_admin($1)`, [adminUser.id]);

  const { rows: [nonAdminUser] } = await db.query(
    `INSERT INTO auth.users(email, raw_user_meta_data) VALUES ('stranger@test.com', '{}'::jsonb) RETURNING id;`
  );

  // Admin creates S01 directly
  await asAdmin(adminUser.id);
  const { rows: [{ res: s01 }] } = await db.query(
    `SELECT public.pos_admin_create_staff('Arjun Waiter', 'S01', '9800000001', 'arjun@ladrizzle.test', 'Main dining') AS res`
  );
  assert.equal(s01.staff_code, 'S01');
  console.log('   ✓ Admin created staff S01');

  // Self-registration request stays pending, then admin approves as S02
  await asService();
  const { rows: [{ res: s02Req }] } = await db.query(
    `SELECT public.pos_submit_staff_request('Maya Server', '9800000002', 'maya@ladrizzle.test', 'Evening shift') AS res`
  );
  assert.equal(s02Req.status, 'pending');

  await asAdmin(nonAdminUser.id);
  await expectFail('non-admin approving staff request', () =>
    db.query(`SELECT public.pos_approve_staff_request($1, 'S02', NULL, NULL)`, [s02Req.id])
  );

  await asAdmin(adminUser.id);
  const { rows: [{ res: s02 }] } = await db.query(
    `SELECT public.pos_approve_staff_request($1, 'S02', 'Bar Terrace', 'Approved') AS res`, [s02Req.id]
  );
  assert.equal(s02.staff_code, 'S02');
  console.log('   ✓ Admin approved pending request as S02');

  // Pair 3 devices: staff, kitchen, bar
  const { rows: [{ res: staffDev }] } = await db.query(`SELECT public.pos_pair_device('Floor Tablet 1', 'staff') AS res`);
  const { rows: [{ res: kdsDev }] } = await db.query(`SELECT public.pos_pair_device('Main Kitchen KDS', 'kitchen') AS res`);
  const { rows: [{ res: barDev }] } = await db.query(`SELECT public.pos_pair_device('Main Bar BDS', 'bar') AS res`);

  // Invalid device & invalid code rejected
  await asService();
  await expectFail('unpaired device login', () =>
    db.query(`SELECT public.pos_start_session($1, 'wrong-token', 'S01')`, [staffDev.device_id])
  );
  await expectFail('invalid staff code', () =>
    db.query(`SELECT public.pos_start_session($1, $2, 'S99')`, [staffDev.device_id, staffDev.device_token])
  );

  // Active S01 signs in WITHOUT PIN
  const { rows: [{ res: s01Sess }] } = await db.query(
    `SELECT public.pos_start_session($1, $2, 'S01') AS res`, [staffDev.device_id, staffDev.device_token]
  );
  const { rows: [{ res: kdsSess }] } = await db.query(
    `SELECT public.pos_start_session($1, $2, NULL) AS res`, [kdsDev.device_id, kdsDev.device_token]
  );
  const { rows: [{ res: barSess }] } = await db.query(
    `SELECT public.pos_start_session($1, $2, NULL) AS res`, [barDev.device_id, barDev.device_token]
  );
  assert.equal(s01Sess.station, 'staff');
  console.log('   ✓ S01 signed in without PIN on paired device; shift auto-created');

  const { rows: shiftRows } = await db.query(`SELECT * FROM public.staff_shifts WHERE session_id = $1`, [s01Sess.session_id]);
  assert.equal(shiftRows.length, 1);

  console.log('7. Testing Zero-Tax Order: 2x₹150 Dish + 1x₹200 Drink => KOT + BOT split + Station Isolation...');
  await asService();
  const { rows: [tbl1] } = await db.query(`SELECT id, number, qr_token FROM public.tables WHERE number = 1`);
  const { rows: [tbl2] } = await db.query(`SELECT id, number, qr_token FROM public.tables WHERE number = 2`);

  const { rows: [foodItem] } = await db.query(
    `INSERT INTO public.menu_items(name, category, price, station, tax_type, is_alcohol, is_available)
     VALUES ('Smoked Chicken Tikka', 'Starters', 150.00, 'kitchen', 'none', false, true) RETURNING *`
  );
  const { rows: [drinkItem] } = await db.query(
    `INSERT INTO public.menu_items(name, category, price, station, tax_type, is_alcohol, is_available)
     VALUES ('Single Malt Pour', 'Whisky', 200.00, 'bar', 'none', true, true) RETURNING *`
  );

  // Submit order with idempotency key
  const idemOrderKey = '11111111-1111-4111-8111-111111111111';
  const orderItemsPayload = JSON.stringify([
    { menu_item_id: foodItem.id, quantity: 2, special_instructions: 'Less spicy' },
    { menu_item_id: drinkItem.id, quantity: 1, special_instructions: 'On rocks' },
  ]);
  const { rows: [{ res: ord1 }] } = await db.query(
    `SELECT public.pos_submit_order($1, $2::jsonb, 'dine_in', 'pos', $3, $4, $5) AS res`,
    [tbl1.id, orderItemsPayload, s01Sess.session_id, s01.id, idemOrderKey]
  );
  assert.equal(Number(ord1.order.total), 500);
  assert.equal(ord1.tickets.length, 2);
  const kot = ord1.tickets.find((t) => t.ticket_type === 'KOT');
  const bot = ord1.tickets.find((t) => t.ticket_type === 'BOT');
  assert.ok(kot && bot, 'Must split into one KOT and one BOT');

  // Replay with same idempotency key => ZERO duplicates
  const { rows: [{ res: ord1Replay }] } = await db.query(
    `SELECT public.pos_submit_order($1, $2::jsonb, 'dine_in', 'pos', $3, $4, $5) AS res`,
    [tbl1.id, orderItemsPayload, s01Sess.session_id, s01.id, idemOrderKey]
  );
  assert.equal(ord1Replay.idempotent_replay, true);
  assert.equal(ord1Replay.order.id, ord1.order.id);
  console.log('   ✓ Order ₹500 created with 1 KOT + 1 BOT; idempotent retry avoided duplicate');

  // Bar CANNOT touch Kitchen ticket
  await expectFail('bar updating kitchen ticket', () =>
    db.query(`SELECT public.pos_set_ticket_status($1, $2, $3, 'ready')`, [barSess.session_id, barSess.session_token, kot.id])
  );
  // Kitchen marks KOT ready, Bar marks BOT ready => 2 notifications (once each)
  await db.query(`SELECT public.pos_set_ticket_status($1, $2, $3, 'ready')`, [kdsSess.session_id, kdsSess.session_token, kot.id]);
  await db.query(`SELECT public.pos_set_ticket_status($1, $2, $3, 'ready')`, [barSess.session_id, barSess.session_token, bot.id]);
  const { rows: notifs } = await db.query(
    `SELECT * FROM public.order_ready_notifications WHERE ticket_id IN ($1, $2)`, [kot.id, bot.id]
  );
  assert.equal(notifs.length, 2);
  console.log('   ✓ Station isolation enforced; ready alerts generated once per ticket');

  // Second round creates ONLY new tickets
  const { rows: [{ res: ordRound2 }] } = await db.query(
    `SELECT public.pos_submit_order($1, $2::jsonb, 'dine_in', 'pos', $3, $4, NULL) AS res`,
    [tbl1.id, JSON.stringify([{ menu_item_id: foodItem.id, quantity: 1 }]), s01Sess.session_id, s01.id]
  );
  assert.equal(ordRound2.tickets.length, 1);
  assert.equal(ordRound2.tickets[0].ticket_type, 'KOT');
  console.log('   ✓ Second round produced only 1 new KOT');

  console.log('8. Testing Price Snapshot Survival + Split Payment (₹200 Cash + ₹300 UPI) + Over-allocation & Over-refund Guards...');
  // Change menu price AFTER order was placed
  await db.query(`UPDATE public.menu_items SET price = 999.00 WHERE id = $1`, [foodItem.id]);

  const { rows: [{ res: inv1 }] } = await db.query(
    `SELECT public.pos_create_invoice($1::uuid[], NULL, 'none', 0, NULL, $2, '22222222-2222-4222-8222-222222222222', NULL, true) AS res`,
    [[ord1.order.id], s01.id]
  );
  assert.equal(Number(inv1.invoice.total), 500, 'Original ₹500 order MUST survive menu price edit');

  // Over-allocation check: cannot invoice the same item again!
  await expectFail('over-allocating already invoiced item', () =>
    db.query(`SELECT public.pos_create_invoice($1::uuid[], NULL, 'none', 0, NULL, $2, NULL, NULL, true)`, [[ord1.order.id], s01.id])
  );

  // Split payment: ₹200 Cash + ₹300 UPI (with retry idempotency!)
  const pay1Key = '33333333-3333-4333-8333-333333333333';
  const pay2Key = '44444444-4444-4444-8444-444444444444';
  const { rows: [{ res: pay1 }] } = await db.query(
    `SELECT public.pos_record_payment($1, 'cash', 200, NULL, $2, $3, 0, 'manual', NULL) AS res`,
    [inv1.invoice.id, pay1Key, s01.id]
  );
  assert.equal(pay1.invoice.status, 'part_paid');
  const { rows: [{ res: pay1Dup }] } = await db.query(
    `SELECT public.pos_record_payment($1, 'cash', 200, NULL, $2, $3, 0, 'manual', NULL) AS res`,
    [inv1.invoice.id, pay1Key, s01.id]
  );
  assert.equal(pay1Dup.idempotent_replay, true);

  const { rows: [{ res: pay2 }] } = await db.query(
    `SELECT public.pos_record_payment($1, 'upi', 300, 'UPI-TXN-12345', $2, $3, 0, 'manual', NULL) AS res`,
    [inv1.invoice.id, pay2Key, s01.id]
  );
  assert.equal(pay2.invoice.status, 'paid');
  // Table 1 MUST NOT be released because round 2 order is still open!
  assert.equal(pay2.table_released, false, 'Table must stay occupied while round 2 order is open');
  const { rows: payCount } = await db.query(`SELECT count(*)::int AS cnt FROM public.payments WHERE invoice_id = $1`, [inv1.invoice.id]);
  assert.equal(payCount[0].cnt, 2);
  console.log('   ✓ Price survived edit; 1 invoice, 2 split payments, idempotent retry ok; table kept open for round 2');

  // Partial refund + over-refund block (admin only)
  await asAdmin(adminUser.id);
  const { rows: [{ res: ref1 }] } = await db.query(
    `SELECT public.pos_issue_refund($1, 50, 'Spilled soup gesture', 'REF-1', NULL) AS res`, [pay1.payment.id]
  );
  assert.equal(Number(ref1.refund.amount), 50);
  await expectFail('over-refund beyond payment amount', () =>
    db.query(`SELECT public.pos_issue_refund($1, 200, 'Too large', 'REF-2', NULL)`, [pay1.payment.id])
  );
  console.log('   ✓ Partial refund succeeded & over-refund blocked');

  console.log('9. Testing Guest QR Isolation & Age Confirmation...');
  await asService();
  // Active visit on table 1
  const { rows: [t1Visit] } = await db.query(`SELECT id FROM public.table_visits WHERE table_id = $1 AND closed_at IS NULL`, [tbl1.id]);

  // Alcohol order without age confirmation MUST fail
  await expectFail('guest alcohol order without age confirmation', () =>
    db.query(
      `SELECT public.pos_submit_guest_request($1, $2, 'order', $3::jsonb, false)`,
      [tbl1.qr_token, t1Visit.id, JSON.stringify({ items: [{ menu_item_id: drinkItem.id, quantity: 1 }] })]
    )
  );
  // With age confirmation, creates pending request (does NOT create KOT/BOT yet!)
  const { rows: [{ res: gReq }] } = await db.query(
    `SELECT public.pos_submit_guest_request($1, $2, 'order', $3::jsonb, true) AS res`,
    [tbl1.qr_token, t1Visit.id, JSON.stringify({ items: [{ menu_item_id: drinkItem.id, quantity: 1 }], note: 'Ice please' })]
  );
  assert.equal(gReq.status, 'pending');
  assert.equal(gReq.order_id, null, 'Guest request must NOT bypass staff acceptance');

  // Wrong table QR token CANNOT submit to table 1 visit
  await expectFail('cross-table guest QR request', () =>
    db.query(
      `SELECT public.pos_submit_guest_request($1, $2, 'call_waiter', '{}'::jsonb, false)`,
      [tbl2.qr_token, t1Visit.id]
    )
  );

  // Staff accepts guest request => creates real order & BOT
  const { rows: [{ res: handled }] } = await db.query(
    `SELECT public.pos_handle_table_request($1, 'accept', $2, $3) AS res`, [gReq.id, s01.id, s01Sess.session_id]
  );
  assert.equal(handled.request.status, 'accepted');
  assert.ok(handled.order.tickets.some((t) => t.ticket_type === 'BOT'));
  console.log('   ✓ Guest QR age check, pending approval & cross-table isolation verified');

  console.log('10. Testing Liquor Bottle Tracking (750ml - 2×60ml = 630ml, idempotent retry)...');
  const { rows: [scotchInv] } = await db.query(
    `INSERT INTO public.inventory_items(sku, name, base_unit, is_alcohol, reorder_level)
     VALUES ('LIQ-SM-750', 'Single Malt 750ml', 'ml', true, 150) RETURNING *`
  );
  await db.query(`SELECT public.pos_record_stock_movement($1, 'opening', 750, 'Opening stock')`, [scotchInv.id]);
  const { rows: [{ res: bottle }] } = await db.query(`SELECT public.pos_open_liquor_bottle($1, 750, NULL) AS res`, [scotchInv.id]);
  const pKey1 = '55555555-5555-4555-8555-555555555555';
  const pKey2 = '66666666-6666-4666-8666-666666666666';
  const { rows: [{ res: pr1 }] } = await db.query(`SELECT public.pos_record_liquor_pour($1, 60, NULL, 'sale', 'Pour 1', $2, $3) AS res`, [bottle.id, pKey1, s01.id]);
  const { rows: [{ res: pr1Dup }] } = await db.query(`SELECT public.pos_record_liquor_pour($1, 60, NULL, 'sale', 'Pour 1 retry', $2, $3) AS res`, [bottle.id, pKey1, s01.id]);
  const { rows: [{ res: pr2 }] } = await db.query(`SELECT public.pos_record_liquor_pour($1, 60, NULL, 'sale', 'Pour 2', $2, $3) AS res`, [bottle.id, pKey2, s01.id]);
  assert.equal(pr1Dup.idempotent_replay, true);
  assert.equal(Number(pr2.remaining_ml), 630);
  const { rows: [onHand] } = await db.query(`SELECT on_hand FROM public.inventory_on_hand WHERE id = $1`, [scotchInv.id]);
  assert.equal(Number(onHand.on_hand), 630);
  console.log('   ✓ 750ml bottle - two 60ml pours = 630ml (retry did not double-deduct)');

  console.log('11. Testing Staff Deactivation Revokes Session & Analytics/Explorer/RLS...');
  await asAdmin(adminUser.id);
  await db.query(`SELECT public.pos_admin_update_staff($1, NULL, NULL, NULL, NULL, NULL, 'inactive')`, [s01.id]);
  await asService();
  const { rows: [{ v: verifiedAfterDeact }] } = await db.query(
    `SELECT public.pos_verify_session($1, $2) AS v`, [s01Sess.session_id, s01Sess.session_token]
  );
  assert.equal(verifiedAfterDeact, null, 'Deactivated staff session must be revoked');

  // Admin analytics & explorer
  await asAdmin(adminUser.id);
  const { rows: [{ res: analytics }] } = await db.query(`SELECT public.pos_admin_analytics() AS res`);
  assert.ok(Number(analytics.summary.gross_billed) >= 500);
  assert.equal(Number(analytics.summary.refunds), 50);

  const { rows: [{ res: explorer }] } = await db.query(`SELECT public.pos_admin_query_table('invoices', NULL, 1, 10) AS res`);
  assert.ok(explorer.total >= 1);

  await expectFail('explorer rejects pos_private/arbitrary table', () =>
    db.query(`SELECT public.pos_admin_query_table('device_credentials', NULL, 1, 10)`)
  );

  // Anonymous & non-admin blocked
  await asAdmin(nonAdminUser.id);
  await expectFail('non-admin calling analytics', () => db.query(`SELECT public.pos_admin_analytics()`));

  await asAnon();
  await expectFail('anon reading invoices directly', () => db.query(`SELECT * FROM public.invoices`));

  // Safe non-destructive menu import preview & duplicate skip
  await asAdmin(adminUser.id);
  const { rows: [{ res: impPreview }] } = await db.query(
    `SELECT public.pos_import_menu_items($1::jsonb, true) AS res`,
    [JSON.stringify([
      { name: 'Smoked Chicken Tikka', category: 'Starters', price: 150, station: 'kitchen' },
      { name: 'Truffle Naan', category: 'Breads', price: 120, station: 'kitchen' },
    ])]
  );
  assert.equal(impPreview.duplicate_count, 1);
  assert.equal(impPreview.new_count, 1);
  console.log('   ✓ Staff deactivation revocation, live analytics, allowlisted explorer, safe import & RLS verified');

  await db.close();
  console.log('\nALL REAL POSTGRESQL MIGRATION & END-TO-END TESTS PASSED! ✅');
}

main().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
