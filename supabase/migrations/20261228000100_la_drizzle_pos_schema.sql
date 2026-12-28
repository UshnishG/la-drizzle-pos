-- La Drizzle persistent POS schema. Apply after the original core tables.
-- Legacy 'owner' is the Admin role. Staff use paired devices and their codes.
BEGIN;
CREATE SCHEMA IF NOT EXISTS pos_private;
REVOKE ALL ON SCHEMA pos_private FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role::text='owner');
$$;
REVOKE ALL ON FUNCTION public.pos_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pos_is_admin() TO authenticated, service_role;
-- Legacy signup grants arbitrary roles. Disable before exposing the updated API.
DROP FUNCTION IF EXISTS public.signup_with_role(text,text,text,public.app_role);
DROP POLICY IF EXISTS "Users can set own role on signup" ON public.user_roles;

CREATE TABLE public.restaurant_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), name text NOT NULL DEFAULT 'La Drizzle',
 address text, phone text, email text, gstin text, licence_number text, logo_url text,
 currency char(3) NOT NULL DEFAULT 'INR', timezone text NOT NULL DEFAULT 'Asia/Kolkata',
 invoice_prefix text NOT NULL DEFAULT 'LD', receipt_footer text, settings jsonb NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.restaurant_settings DEFAULT VALUES;

CREATE SEQUENCE public.staff_code_seq;
CREATE TABLE public.staff_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), staff_code text NOT NULL UNIQUE CHECK(staff_code ~ '^[A-Z][A-Z0-9-]{1,19}$'),
 full_name text NOT NULL CHECK(length(trim(full_name))>0), phone text, email text, assigned_section text,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive','pending')),
 created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.next_staff_code() RETURNS text LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE n bigint; candidate text;
BEGIN
 LOOP
  n:=nextval('public.staff_code_seq'); candidate:='S'||lpad(n::text,greatest(2,length(n::text)),'0');
  EXIT WHEN NOT EXISTS(SELECT 1 FROM public.staff_members WHERE staff_code=candidate);
 END LOOP;
 RETURN candidate;
END; $$;
ALTER TABLE public.staff_members ALTER COLUMN staff_code SET DEFAULT public.next_staff_code();
REVOKE ALL ON FUNCTION public.next_staff_code() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.next_staff_code() TO authenticated,service_role;
CREATE TABLE public.staff_registration_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text NOT NULL, phone text, email text,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 staff_id uuid REFERENCES public.staff_members(id), reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 notes text, requested_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz
);
CREATE TABLE public.pos_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, station text NOT NULL CHECK(station IN ('staff','kitchen','bar')),
 is_active boolean NOT NULL DEFAULT true, registered_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz
);
CREATE TABLE pos_private.device_credentials (
 device_id uuid PRIMARY KEY REFERENCES public.pos_devices(id), token_hash bytea NOT NULL UNIQUE
);
CREATE TABLE public.pos_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), device_id uuid NOT NULL REFERENCES public.pos_devices(id),
 staff_id uuid REFERENCES public.staff_members(id), station text NOT NULL CHECK(station IN ('staff','kitchen','bar')),
 staff_code_snapshot text, started_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, ended_at timestamptz,
 CHECK((station='staff')=(staff_id IS NOT NULL)), CHECK(expires_at>started_at)
);
CREATE TABLE pos_private.session_credentials (
 session_id uuid PRIMARY KEY REFERENCES public.pos_sessions(id), token_hash bytea NOT NULL UNIQUE
);
CREATE TABLE public.staff_shifts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), staff_id uuid NOT NULL REFERENCES public.staff_members(id),
 session_id uuid REFERENCES public.pos_sessions(id), started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
 CHECK(ended_at IS NULL OR ended_at>=started_at)
);
CREATE TABLE public.staff_login_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), device_id uuid REFERENCES public.pos_devices(id), staff_id uuid REFERENCES public.staff_members(id),
 success boolean NOT NULL, reason text, attempted_at timestamptz NOT NULL DEFAULT now()
);

-- Paired device secrets are returned once, stored only as SHA-256 digests.
CREATE FUNCTION public.pos_pair_device(p_name text,p_station text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE d uuid; secret text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
BEGIN
 IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
 INSERT INTO public.pos_devices(name,station,registered_by) VALUES(p_name,p_station,auth.uid()) RETURNING id INTO d;
 INSERT INTO pos_private.device_credentials VALUES(d,sha256(convert_to(secret,'UTF8')));
 RETURN jsonb_build_object('device_id',d,'device_token',secret);
END; $$;
REVOKE ALL ON FUNCTION public.pos_pair_device(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pos_pair_device(text,text) TO authenticated;
CREATE FUNCTION public.pos_start_session(p_device_id uuid,p_device_token text,p_staff_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE d public.pos_devices%ROWTYPE; s public.staff_members%ROWTYPE; sid uuid;
 secret text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''); expiry timestamptz:=now()+interval '12 hours';
BEGIN
 SELECT dev.* INTO d FROM public.pos_devices dev JOIN pos_private.device_credentials c ON c.device_id=dev.id
 WHERE dev.id=p_device_id AND dev.is_active AND c.token_hash=sha256(convert_to(p_device_token,'UTF8'));
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid terminal or credentials'; END IF;
 IF d.station='staff' THEN
  SELECT * INTO s FROM public.staff_members WHERE staff_code=upper(trim(p_staff_code)) AND status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid terminal or credentials'; END IF;
 ELSIF p_staff_code IS NOT NULL THEN RAISE EXCEPTION 'Station does not use staff codes'; END IF;
 INSERT INTO public.pos_sessions(device_id,staff_id,station,staff_code_snapshot,expires_at)
 VALUES(d.id,s.id,d.station,s.staff_code,expiry) RETURNING id INTO sid;
 INSERT INTO pos_private.session_credentials VALUES(sid,sha256(convert_to(secret,'UTF8')));
 UPDATE public.pos_devices SET last_seen_at=now() WHERE id=d.id;
 INSERT INTO public.staff_login_attempts(device_id,staff_id,success) VALUES(d.id,s.id,true);
 RETURN jsonb_build_object('session_id',sid,'session_token',secret,'staff_id',s.id,'station',d.station,'expires_at',expiry);
END; $$;
REVOKE ALL ON FUNCTION public.pos_start_session(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pos_start_session(uuid,text,text) TO service_role;
CREATE FUNCTION public.pos_verify_session(p_session_id uuid,p_session_token text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT s.id FROM public.pos_sessions s JOIN pos_private.session_credentials c ON c.session_id=s.id
 JOIN public.pos_devices d ON d.id=s.device_id LEFT JOIN public.staff_members m ON m.id=s.staff_id
 WHERE s.id=p_session_id AND c.token_hash=sha256(convert_to(p_session_token,'UTF8')) AND s.ended_at IS NULL
 AND s.expires_at>now() AND d.is_active AND d.station=s.station AND (s.station<>'staff' OR (m.status='active' AND m.staff_code=s.staff_code_snapshot));
$$;
REVOKE ALL ON FUNCTION public.pos_verify_session(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pos_verify_session(uuid,text) TO service_role;
CREATE FUNCTION public.pos_end_session(p_session_id uuid,p_session_token text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF public.pos_verify_session(p_session_id,p_session_token) IS NULL THEN RAISE EXCEPTION 'Invalid session'; END IF;
 PERFORM set_config('app.pos_actor_session',p_session_id::text,true);
 UPDATE public.pos_sessions SET ended_at=now() WHERE id=p_session_id;
END; $$;
REVOKE ALL ON FUNCTION public.pos_end_session(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pos_end_session(uuid,text) TO service_role;
CREATE FUNCTION public.pos_admin_revoke_session(p_session_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
 UPDATE public.pos_sessions SET ended_at=coalesce(ended_at,now()) WHERE id=p_session_id;
END; $$;
REVOKE ALL ON FUNCTION public.pos_admin_revoke_session(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pos_admin_revoke_session(uuid) TO authenticated;

CREATE TABLE public.table_sections (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, display_order int NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.table_sections(name) VALUES('Main dining');
ALTER TABLE public.tables ADD COLUMN IF NOT EXISTS section_id uuid REFERENCES public.table_sections(id),
 ADD COLUMN IF NOT EXISTS label text, ADD COLUMN IF NOT EXISTS capacity int NOT NULL DEFAULT 4 CHECK(capacity>0),
 ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true, ADD COLUMN IF NOT EXISTS qr_token uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS assigned_staff_id uuid REFERENCES public.staff_members(id);
CREATE UNIQUE INDEX IF NOT EXISTS tables_qr_token_uidx ON public.tables(qr_token);
UPDATE public.tables SET section_id=(SELECT id FROM public.table_sections WHERE name='Main dining') WHERE section_id IS NULL;
CREATE TABLE public.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text, phone text, email text, marketing_consent boolean NOT NULL DEFAULT false, birthday date, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.reservations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), table_id uuid NOT NULL REFERENCES public.tables(id), customer_id uuid REFERENCES public.customers(id), guest_name text NOT NULL, guest_phone text,
 party_size int NOT NULL CHECK(party_size>0), reserved_for timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'confirmed' CHECK(status IN ('pending','confirmed','seated','completed','cancelled','no_show')), notes text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.table_visits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), table_id uuid NOT NULL REFERENCES public.tables(id), staff_id uuid REFERENCES public.staff_members(id), customer_id uuid REFERENCES public.customers(id),
 guest_count int CHECK(guest_count>0), opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz, CHECK(closed_at IS NULL OR closed_at>=opened_at)
);
CREATE UNIQUE INDEX table_visits_one_open ON public.table_visits(table_id) WHERE closed_at IS NULL;

CREATE TABLE public.menu_categories (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, display_order int NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.menu_categories(name) SELECT DISTINCT category FROM public.menu_items ON CONFLICT DO NOTHING;
CREATE TABLE public.tax_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, is_active boolean NOT NULL DEFAULT true, inclusive boolean NOT NULL DEFAULT false);
CREATE TABLE public.tax_rates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tax_profile_id uuid NOT NULL REFERENCES public.tax_profiles(id), name text NOT NULL,
 rate numeric(7,4) NOT NULL CHECK(rate BETWEEN 0 AND 100), effective_from timestamptz NOT NULL DEFAULT now(), effective_until timestamptz,
 CHECK(effective_until IS NULL OR effective_until>effective_from)
);
ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS category_id uuid REFERENCES public.menu_categories(id),
 ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS image_url text,
 ADD COLUMN IF NOT EXISTS tax_profile_id uuid REFERENCES public.tax_profiles(id), ADD COLUMN IF NOT EXISTS tax_type text NOT NULL DEFAULT 'none',
 ADD COLUMN IF NOT EXISTS station text NOT NULL DEFAULT 'kitchen' CHECK(station IN ('kitchen','bar')),
 ADD COLUMN IF NOT EXISTS has_variants boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS is_alcohol boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS is_vegetarian boolean, ADD COLUMN IF NOT EXISTS allergens text[] NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS archived_at timestamptz;
UPDATE public.menu_items m SET category_id=c.id FROM public.menu_categories c WHERE c.name=m.category AND m.category_id IS NULL;
UPDATE public.menu_items SET station='bar',is_alcohol=true WHERE tax_type='alcohol_vat';
-- Admin must review existing menu station and tax configuration; no rates are assumed.
CREATE TABLE IF NOT EXISTS public.menu_item_variants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), menu_item_id uuid NOT NULL REFERENCES public.menu_items(id), variant_name text NOT NULL,
 price numeric(12,2) NOT NULL CHECK(price>=0), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(menu_item_id,variant_name)
);
ALTER TABLE public.menu_item_variants ADD COLUMN IF NOT EXISTS volume_ml numeric(12,3) CHECK(volume_ml>0), ADD COLUMN IF NOT EXISTS is_available boolean NOT NULL DEFAULT true;
CREATE TABLE public.menu_addons (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), menu_item_id uuid NOT NULL REFERENCES public.menu_items(id), name text NOT NULL, price numeric(12,2) NOT NULL DEFAULT 0 CHECK(price>=0), is_available boolean NOT NULL DEFAULT true);
CREATE TABLE public.promotions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, coupon_code text UNIQUE, discount_type text NOT NULL CHECK(discount_type IN ('flat','percentage')),
 value numeric(12,2) NOT NULL CHECK(value>0), starts_at timestamptz, ends_at timestamptz, is_active boolean NOT NULL DEFAULT true, CHECK(discount_type<>'percentage' OR value<=100)
);

ALTER TABLE public.orders ALTER COLUMN table_id DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS order_number bigint GENERATED BY DEFAULT AS IDENTITY,
 ADD COLUMN IF NOT EXISTS visit_id uuid REFERENCES public.table_visits(id), ADD COLUMN IF NOT EXISTS staff_id uuid REFERENCES public.staff_members(id),
 ADD COLUMN IF NOT EXISTS staff_code_snapshot text, ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.pos_sessions(id), ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers(id),
 ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'dine_in' CHECK(order_type IN ('dine_in','takeaway','delivery')),
 ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'pos' CHECK(source IN ('pos','table_qr','online','phone')), ADD COLUMN IF NOT EXISTS idempotency_key uuid UNIQUE,
 ADD COLUMN IF NOT EXISTS is_tab boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS tab_opened_at timestamptz,
 ADD COLUMN IF NOT EXISTS discount_type text NOT NULL DEFAULT 'none', ADD COLUMN IF NOT EXISTS discount_value numeric(12,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS discount_amount numeric(12,2) NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS cgst numeric(12,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS sgst numeric(12,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS vat numeric(12,2) NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS payment_method text, ADD COLUMN IF NOT EXISTS settled_at timestamptz, ADD COLUMN IF NOT EXISTS settled_by uuid REFERENCES auth.users(id), ADD COLUMN IF NOT EXISTS settled_staff_id uuid REFERENCES public.staff_members(id);
CREATE UNIQUE INDEX orders_number_uidx ON public.orders(order_number);
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_status_check CHECK(status IN ('pending','preparing','ready','served','paid','cancelled','held'));
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS variant_id uuid REFERENCES public.menu_item_variants(id), ADD COLUMN IF NOT EXISTS variant_name text,
 ADD COLUMN IF NOT EXISTS unit_price numeric(12,2), ADD COLUMN IF NOT EXISTS item_name_snapshot text, ADD COLUMN IF NOT EXISTS station text CHECK(station IN ('kitchen','bar')),
 ADD COLUMN IF NOT EXISTS tax_type text, ADD COLUMN IF NOT EXISTS tax_snapshot jsonb NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS is_void boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS voided_at timestamptz, ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES auth.users(id), ADD COLUMN IF NOT EXISTS void_reason text,
 ADD COLUMN IF NOT EXISTS voided_staff_id uuid REFERENCES public.staff_members(id), ADD COLUMN IF NOT EXISTS created_staff_id uuid REFERENCES public.staff_members(id);
CREATE TABLE public.order_item_addons (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_item_id uuid NOT NULL REFERENCES public.order_items(id), addon_id uuid REFERENCES public.menu_addons(id), name_snapshot text NOT NULL, unit_price numeric(12,2) NOT NULL CHECK(unit_price>=0), quantity int NOT NULL DEFAULT 1 CHECK(quantity>0));
CREATE TABLE public.table_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), table_id uuid NOT NULL REFERENCES public.tables(id), visit_id uuid REFERENCES public.table_visits(id),
 request_type text NOT NULL CHECK(request_type IN ('call_waiter','request_bill','order')), payload jsonb NOT NULL DEFAULT '{}',
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','completed')), order_id uuid REFERENCES public.orders(id), handled_by uuid REFERENCES public.staff_members(id), created_at timestamptz NOT NULL DEFAULT now(), handled_at timestamptz
);
CREATE TABLE public.table_transfers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), visit_id uuid REFERENCES public.table_visits(id), order_id uuid REFERENCES public.orders(id), from_table_id uuid NOT NULL REFERENCES public.tables(id), to_table_id uuid NOT NULL REFERENCES public.tables(id),
 action text NOT NULL CHECK(action IN ('move','merge')), staff_id uuid REFERENCES public.staff_members(id), reason text, created_at timestamptz NOT NULL DEFAULT now()
);

-- KOT/BOT tickets retain the exact originally submitted item details.
CREATE TABLE public.preparation_tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ticket_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 order_id uuid NOT NULL REFERENCES public.orders(id), station text NOT NULL CHECK(station IN ('kitchen','bar')),
 ticket_type text GENERATED ALWAYS AS (CASE WHEN station='kitchen' THEN 'KOT' ELSE 'BOT' END) STORED,
 staff_id uuid REFERENCES public.staff_members(id), table_number_snapshot int,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','preparing','ready','served','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(), ready_at timestamptz, served_at timestamptz, UNIQUE(id,order_id)
);
CREATE UNIQUE INDEX order_items_id_order_uidx ON public.order_items(id,order_id);
CREATE TABLE public.preparation_ticket_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id uuid NOT NULL, order_id uuid NOT NULL, order_item_id uuid NOT NULL,
 item_name text NOT NULL, variant_name text, quantity int NOT NULL CHECK(quantity>0), instructions text,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','preparing','ready','served','cancelled')),
 FOREIGN KEY(ticket_id,order_id) REFERENCES public.preparation_tickets(id,order_id),
 FOREIGN KEY(order_item_id,order_id) REFERENCES public.order_items(id,order_id), UNIQUE(ticket_id,order_item_id)
);
CREATE TABLE public.preparation_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id uuid NOT NULL REFERENCES public.preparation_tickets(id),
 session_id uuid REFERENCES public.pos_sessions(id), actor_admin_id uuid REFERENCES auth.users(id), action text NOT NULL,
 details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.order_ready_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id uuid NOT NULL REFERENCES public.preparation_tickets(id),
 recipient_staff_id uuid REFERENCES public.staff_members(id), created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz
);

-- Invoices can consolidate multiple orders or split their items.
CREATE TABLE public.invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 visit_id uuid REFERENCES public.table_visits(id), customer_id uuid REFERENCES public.customers(id), staff_id uuid REFERENCES public.staff_members(id), issued_by uuid REFERENCES auth.users(id),
 customer_snapshot jsonb NOT NULL DEFAULT '{}', merchant_snapshot jsonb NOT NULL DEFAULT '{}',
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','issued','part_paid','paid','void','refunded')),
 subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK(subtotal>=0), discount numeric(12,2) NOT NULL DEFAULT 0 CHECK(discount>=0),
 tax numeric(12,2) NOT NULL DEFAULT 0 CHECK(tax>=0), round_off numeric(12,2) NOT NULL DEFAULT 0,
 total numeric(12,2) NOT NULL DEFAULT 0 CHECK(total>=0), currency char(3) NOT NULL DEFAULT 'INR',
 issued_at timestamptz, paid_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), idempotency_key uuid UNIQUE
);
CREATE TABLE public.invoice_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES public.invoices(id), order_item_id uuid NOT NULL REFERENCES public.order_items(id),
 item_name text NOT NULL, variant_name text, quantity numeric(12,3) NOT NULL CHECK(quantity>0), unit_price numeric(12,2) NOT NULL CHECK(unit_price>=0),
 discount_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK(discount_amount>=0), tax_breakdown jsonb NOT NULL DEFAULT '{}', line_total numeric(12,2) NOT NULL CHECK(line_total>=0)
);
CREATE TABLE public.payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES public.invoices(id), staff_id uuid REFERENCES public.staff_members(id), admin_id uuid REFERENCES auth.users(id),
 method text NOT NULL CHECK(method IN ('cash','card','upi','credit','other')), amount numeric(12,2) NOT NULL CHECK(amount>0),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','failed','void')), external_reference text,
 idempotency_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, received_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payment_external_ref_uidx ON public.payments(method,external_reference) WHERE external_reference IS NOT NULL;
CREATE TABLE public.refunds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), payment_id uuid NOT NULL REFERENCES public.payments(id), amount numeric(12,2) NOT NULL CHECK(amount>0),
 reason text NOT NULL, approved_by uuid NOT NULL REFERENCES auth.users(id), status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','failed')),
 reference text, idempotency_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.invoice_adjustments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES public.invoices(id), promotion_id uuid REFERENCES public.promotions(id), reason text NOT NULL,
 amount numeric(12,2) NOT NULL, approved_by uuid REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.cash_shifts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), device_id uuid REFERENCES public.pos_devices(id), opened_by uuid REFERENCES auth.users(id), closed_by uuid REFERENCES auth.users(id),
 opening_cash numeric(12,2) NOT NULL CHECK(opening_cash>=0), declared_closing_cash numeric(12,2), expected_closing_cash numeric(12,2), opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);
CREATE TABLE public.cash_movements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shift_id uuid NOT NULL REFERENCES public.cash_shifts(id), payment_id uuid REFERENCES public.payments(id), refund_id uuid REFERENCES public.refunds(id),
 movement_type text NOT NULL CHECK(movement_type IN ('sale','refund','deposit','withdrawal','expense','tip')), amount numeric(12,2) NOT NULL CHECK(amount>0), reason text,
 admin_id uuid REFERENCES auth.users(id), staff_id uuid REFERENCES public.staff_members(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.expenses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), category text NOT NULL, description text NOT NULL, amount numeric(12,2) NOT NULL CHECK(amount>0),
 expense_date date NOT NULL DEFAULT current_date, method text, receipt_url text, recorded_by uuid REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now()
);

-- Inventory in decimal base units (ml, g, count). Stock is derived from a movement ledger.
CREATE TABLE public.inventory_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sku text UNIQUE, name text NOT NULL, base_unit text NOT NULL CHECK(base_unit IN ('ml','g','each')), is_alcohol boolean NOT NULL DEFAULT false, reorder_level numeric(14,3) NOT NULL DEFAULT 0 CHECK(reorder_level>=0), is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.suppliers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, phone text, email text, address text, tax_id text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.purchase_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), supplier_id uuid NOT NULL REFERENCES public.suppliers(id), reference text,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','ordered','part_received','received','cancelled')), ordered_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES auth.users(id)
);
CREATE TABLE public.purchase_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), purchase_id uuid NOT NULL REFERENCES public.purchase_orders(id), inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id),
 quantity numeric(14,3) NOT NULL CHECK(quantity>0), unit_cost numeric(14,4) NOT NULL CHECK(unit_cost>=0), lot_number text, expiry_date date
);
CREATE TABLE public.recipe_components (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), menu_item_id uuid NOT NULL REFERENCES public.menu_items(id), variant_id uuid REFERENCES public.menu_item_variants(id),
 inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id), quantity numeric(14,3) NOT NULL CHECK(quantity>0)
);
CREATE UNIQUE INDEX recipe_base_uidx ON public.recipe_components(menu_item_id,inventory_item_id) WHERE variant_id IS NULL;
CREATE UNIQUE INDEX recipe_variant_uidx ON public.recipe_components(menu_item_id,variant_id,inventory_item_id) WHERE variant_id IS NOT NULL;
CREATE TABLE public.inventory_lots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id), purchase_item_id uuid REFERENCES public.purchase_items(id),
 lot_number text, expiry_date date, received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.stock_movements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id), lot_id uuid REFERENCES public.inventory_lots(id), purchase_item_id uuid REFERENCES public.purchase_items(id),
 order_item_id uuid REFERENCES public.order_items(id), staff_id uuid REFERENCES public.staff_members(id), admin_id uuid REFERENCES auth.users(id),
 movement_type text NOT NULL CHECK(movement_type IN ('opening','purchase','sale','waste','spill','complimentary','return','adjustment','transfer')),
 quantity_delta numeric(14,3) NOT NULL CHECK(quantity_delta<>0), notes text, unit_cost numeric(14,4), idempotency_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.liquor_bottles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id), lot_id uuid REFERENCES public.inventory_lots(id), bottle_volume_ml numeric(14,3) NOT NULL CHECK(bottle_volume_ml>0),
 status text NOT NULL DEFAULT 'sealed' CHECK(status IN ('sealed','open','empty','discarded')), opened_at timestamptz, closed_at timestamptz
);
CREATE TABLE public.liquor_pours (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bottle_id uuid NOT NULL REFERENCES public.liquor_bottles(id), stock_movement_id uuid NOT NULL UNIQUE REFERENCES public.stock_movements(id), volume_ml numeric(14,3) NOT NULL CHECK(volume_ml>0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.stock_counts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id), expected_quantity numeric(14,3) NOT NULL, counted_quantity numeric(14,3) NOT NULL CHECK(counted_quantity>=0), counted_by uuid REFERENCES auth.users(id), notes text, counted_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.customer_feedback (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid REFERENCES public.customers(id), invoice_id uuid REFERENCES public.invoices(id), rating smallint NOT NULL CHECK(rating BETWEEN 1 AND 5), comments text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.loyalty_ledger (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES public.customers(id), invoice_id uuid REFERENCES public.invoices(id), points_delta int NOT NULL CHECK(points_delta<>0), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.print_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid REFERENCES public.invoices(id), ticket_id uuid REFERENCES public.preparation_tickets(id), device_id uuid REFERENCES public.pos_devices(id),
 printer_name text, status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','printed','failed','cancelled')), attempt_count int NOT NULL DEFAULT 0 CHECK(attempt_count>=0), last_error text, created_at timestamptz NOT NULL DEFAULT now(), printed_at timestamptz,
 CHECK((invoice_id IS NOT NULL)<>(ticket_id IS NOT NULL))
);
CREATE TABLE public.integration_orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider text NOT NULL, external_id text NOT NULL, order_id uuid REFERENCES public.orders(id), status text NOT NULL, payload jsonb NOT NULL DEFAULT '{}', received_at timestamptz NOT NULL DEFAULT now(), UNIQUE(provider,external_id));
CREATE TABLE public.daily_closures (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_date date NOT NULL UNIQUE, snapshot jsonb NOT NULL, closed_by uuid REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now());

CREATE FUNCTION public.pos_snapshot_order() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE s public.pos_sessions%ROWTYPE; code text;
BEGIN
 IF NEW.session_id IS NOT NULL THEN
  SELECT * INTO STRICT s FROM public.pos_sessions WHERE id=NEW.session_id AND station='staff';
  IF NEW.staff_id IS NOT NULL AND NEW.staff_id<>s.staff_id THEN RAISE EXCEPTION 'Staff/session mismatch'; END IF;
  NEW.staff_id:=s.staff_id; NEW.staff_code_snapshot:=s.staff_code_snapshot;
 ELSIF NEW.staff_id IS NOT NULL THEN
  SELECT staff_code INTO STRICT code FROM public.staff_members WHERE id=NEW.staff_id;
  NEW.staff_code_snapshot:=code;
 END IF;
 IF NEW.order_type='dine_in' AND NEW.table_id IS NULL THEN RAISE EXCEPTION 'Dine-in order requires a table'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER pos_snapshot_order BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION public.pos_snapshot_order();

-- Snapshot newly ordered items without inventing historical prices for legacy rows.
CREATE FUNCTION public.pos_snapshot_order_item() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE m public.menu_items%ROWTYPE; v public.menu_item_variants%ROWTYPE;
BEGIN
 SELECT * INTO STRICT m FROM public.menu_items WHERE id=NEW.menu_item_id;
 IF NEW.variant_id IS NOT NULL THEN
  SELECT * INTO STRICT v FROM public.menu_item_variants WHERE id=NEW.variant_id AND menu_item_id=m.id;
 END IF;
 IF NEW.quantity<=0 THEN RAISE EXCEPTION 'Quantity must be positive'; END IF;
 NEW.item_name_snapshot:=m.name; NEW.station:=m.station;
 NEW.variant_name:=coalesce(v.variant_name,NEW.variant_name);
 NEW.unit_price:=coalesce(NEW.unit_price,v.price,m.price);
 IF NEW.unit_price<0 THEN RAISE EXCEPTION 'Price cannot be negative'; END IF;
 NEW.tax_type:=coalesce(NEW.tax_type,m.tax_type);
 SELECT staff_id INTO NEW.created_staff_id FROM public.orders WHERE id=NEW.order_id;
 RETURN NEW;
END; $$;
CREATE TRIGGER pos_snapshot_order_item BEFORE INSERT ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.pos_snapshot_order_item();

-- Each INSERT batch is split into the relevant stations; subsequent orders generate fresh tickets.
CREATE FUNCTION public.pos_create_tickets() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE b record; ticket uuid;
BEGIN
 FOR b IN SELECT order_id,station FROM inserted_items WHERE NOT is_void GROUP BY order_id,station LOOP
  INSERT INTO public.preparation_tickets(order_id,station,staff_id,table_number_snapshot)
   SELECT o.id,b.station,o.staff_id,t.number FROM public.orders o LEFT JOIN public.tables t ON t.id=o.table_id WHERE o.id=b.order_id RETURNING id INTO ticket;
  INSERT INTO public.preparation_ticket_items(ticket_id,order_id,order_item_id,item_name,variant_name,quantity,instructions,status)
   SELECT ticket,n.order_id,n.id,n.item_name_snapshot,n.variant_name,n.quantity,n.special_instructions,n.status FROM inserted_items n
   WHERE n.order_id=b.order_id AND n.station=b.station AND NOT n.is_void;
  INSERT INTO public.preparation_events(ticket_id,action) VALUES(ticket,'created');
 END LOOP;
 RETURN NULL;
END; $$;
CREATE TRIGGER pos_create_tickets AFTER INSERT ON public.order_items REFERENCING NEW TABLE AS inserted_items FOR EACH STATEMENT EXECUTE FUNCTION public.pos_create_tickets();

CREATE FUNCTION public.pos_sync_ticket_status() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t record; next_status text; previous_status text; session_id uuid;
BEGIN
 IF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.is_void IS NOT DISTINCT FROM OLD.is_void
 AND NEW.quantity IS NOT DISTINCT FROM OLD.quantity AND NEW.special_instructions IS NOT DISTINCT FROM OLD.special_instructions THEN RETURN NULL; END IF;
 session_id:=nullif(current_setting('app.pos_actor_session',true),'')::uuid;
 FOR t IN SELECT ticket_id FROM public.preparation_ticket_items WHERE order_item_id=NEW.id LOOP
  UPDATE public.preparation_ticket_items SET status=CASE WHEN NEW.is_void THEN 'cancelled' ELSE NEW.status END WHERE ticket_id=t.ticket_id AND order_item_id=NEW.id;
  SELECT status INTO previous_status FROM public.preparation_tickets WHERE id=t.ticket_id FOR UPDATE;
  SELECT CASE WHEN bool_and(status='cancelled') THEN 'cancelled'
    WHEN bool_and(status IN ('served','cancelled')) THEN 'served'
    WHEN bool_and(status IN ('ready','served','cancelled')) THEN 'ready'
    WHEN bool_and(status IN ('pending','cancelled')) THEN 'pending' ELSE 'preparing' END
   INTO next_status FROM public.preparation_ticket_items WHERE ticket_id=t.ticket_id;
  UPDATE public.preparation_tickets SET status=next_status,
   ready_at=CASE WHEN next_status='ready' THEN coalesce(ready_at,now()) ELSE ready_at END,
   served_at=CASE WHEN next_status='served' THEN coalesce(served_at,now()) ELSE served_at END WHERE id=t.ticket_id;
  INSERT INTO public.preparation_events(ticket_id,session_id,actor_admin_id,action,details)
   VALUES(t.ticket_id,session_id,auth.uid(),'item_updated',jsonb_build_object('item_id',NEW.id,'previous_status',OLD.status,'status',NEW.status,'void',NEW.is_void,'quantity',NEW.quantity,'instructions',NEW.special_instructions));
  IF next_status='ready' AND previous_status<>'ready' THEN
   INSERT INTO public.order_ready_notifications(ticket_id,recipient_staff_id) SELECT id,staff_id FROM public.preparation_tickets WHERE id=t.ticket_id;
  END IF;
 END LOOP;
 RETURN NULL;
END; $$;
CREATE TRIGGER pos_sync_ticket_status AFTER UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.pos_sync_ticket_status();

-- Trusted API calls this function to mark only its assigned station's tickets.
CREATE FUNCTION public.pos_set_ticket_status(p_session_id uuid,p_session_token text,p_ticket_id uuid,p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s public.pos_sessions%ROWTYPE; t public.preparation_tickets%ROWTYPE;
BEGIN
 IF public.pos_verify_session(p_session_id,p_session_token) IS NULL THEN RAISE EXCEPTION 'Invalid session'; END IF;
 SELECT * INTO STRICT s FROM public.pos_sessions WHERE id=p_session_id;
 SELECT * INTO STRICT t FROM public.preparation_tickets WHERE id=p_ticket_id FOR UPDATE;
 IF s.station<>t.station OR s.station NOT IN ('kitchen','bar') THEN RAISE EXCEPTION 'Wrong station'; END IF;
 IF p_status IS NULL OR p_status NOT IN ('preparing','ready') OR t.status NOT IN ('pending','preparing') THEN RAISE EXCEPTION 'Invalid ticket transition'; END IF;
 PERFORM set_config('app.pos_actor_session',s.id::text,true);
 UPDATE public.order_items SET status=p_status WHERE id IN(SELECT order_item_id FROM public.preparation_ticket_items WHERE ticket_id=t.id)
  AND NOT is_void AND status IN ('pending','preparing');
END; $$;
REVOKE ALL ON FUNCTION public.pos_set_ticket_status(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pos_set_ticket_status(uuid,text,uuid,text) TO service_role;

-- Append-only audit journal. Credentials are deliberately excluded.
CREATE TABLE public.pos_audit_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, entity text NOT NULL, entity_id text,
 action text NOT NULL CHECK(action IN ('INSERT','UPDATE','DELETE')), admin_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 actor_session_id uuid REFERENCES public.pos_sessions(id), before_data jsonb, after_data jsonb, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.pos_audit_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE old_data jsonb; new_data jsonb; session_text text;
BEGIN
 IF TG_OP<>'INSERT' THEN old_data:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN new_data:=to_jsonb(NEW); END IF;
 session_text:=nullif(current_setting('app.pos_actor_session',true),'');
 INSERT INTO public.pos_audit_log(entity,entity_id,action,admin_id,actor_session_id,before_data,after_data)
 VALUES(TG_TABLE_NAME,coalesce(new_data->>'id',old_data->>'id'),TG_OP,auth.uid(),session_text::uuid,old_data,new_data);
 RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.pos_audit_change() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.pos_create_tickets() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.pos_sync_ticket_status() FROM PUBLIC,anon,authenticated;

CREATE INDEX orders_table_status_idx ON public.orders(table_id,status);
CREATE INDEX orders_staff_date_idx ON public.orders(staff_id,created_at DESC);
CREATE INDEX order_items_order_idx ON public.order_items(order_id);
CREATE INDEX tickets_station_status_idx ON public.preparation_tickets(station,status,created_at);
CREATE INDEX invoices_issued_idx ON public.invoices(issued_at DESC);
CREATE INDEX payments_invoice_idx ON public.payments(invoice_id);
CREATE INDEX stock_movements_item_time_idx ON public.stock_movements(inventory_item_id,created_at DESC);
CREATE INDEX audit_entity_time_idx ON public.pos_audit_log(entity,entity_id,changed_at DESC);
CREATE INDEX sessions_staff_time_idx ON public.pos_sessions(staff_id,started_at DESC);

-- Replace legacy policies. All operational data is readable by Admin; the anonymous
-- key alone cannot read it. Staff and station writes use scoped, verified API calls.
DO $$ DECLARE t text; p record;
BEGIN
 FOREACH t IN ARRAY ARRAY['profiles','user_roles','restaurant_settings','staff_members','staff_registration_requests','pos_devices','pos_sessions','staff_shifts','staff_login_attempts',
 'table_sections','tables','customers','reservations','table_visits','menu_categories','tax_profiles','tax_rates','menu_items','menu_item_variants','menu_addons','promotions',
 'orders','order_items','order_item_addons','table_requests','table_transfers','preparation_tickets','preparation_ticket_items','preparation_events','order_ready_notifications',
 'invoices','invoice_lines','payments','refunds','invoice_adjustments','cash_shifts','cash_movements','expenses','inventory_items','suppliers','purchase_orders','purchase_items','recipe_components','inventory_lots','stock_movements','liquor_bottles','liquor_pours','stock_counts',
 'customer_feedback','loyalty_ledger','print_jobs','integration_orders','daily_closures','pos_audit_log'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=t LOOP
   EXECUTE format('DROP POLICY %I ON public.%I',p.policyname,t);
  END LOOP;
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
  EXECUTE format('REVOKE DELETE,TRUNCATE ON public.%I FROM service_role',t);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated,service_role',t);
  EXECUTE format('CREATE POLICY pos_admin_read ON public.%I FOR SELECT TO authenticated USING (public.pos_is_admin())',t);
  -- Financial ledgers, station tickets and history are mutated by transactional APIs, not raw browser writes.
  IF t IN ('restaurant_settings','staff_members','staff_registration_requests','pos_devices','table_sections','tables','customers','reservations','menu_categories','tax_profiles','tax_rates','menu_items','menu_item_variants','menu_addons','promotions','inventory_items','suppliers','recipe_components') THEN
   EXECUTE format('GRANT INSERT,UPDATE ON public.%I TO authenticated',t);
   EXECUTE format('CREATE POLICY pos_admin_insert ON public.%I FOR INSERT TO authenticated WITH CHECK(public.pos_is_admin())',t);
   EXECUTE format('CREATE POLICY pos_admin_update ON public.%I FOR UPDATE TO authenticated USING(public.pos_is_admin()) WITH CHECK(public.pos_is_admin())',t);
  END IF;
  IF t<>'pos_audit_log' THEN
   EXECUTE format('GRANT INSERT,UPDATE ON public.%I TO service_role',t);
   EXECUTE format('CREATE TRIGGER pos_audit AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pos_audit_change()',t);
  ELSE
   EXECUTE format('REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.%I FROM service_role',t);
  END IF;
 END LOOP;
END $$;
-- Admin signup must go through a verified bootstrap/invitation server flow.
CREATE FUNCTION public.pos_provision_admin(p_user_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 INSERT INTO public.user_roles(user_id,role) VALUES(p_user_id,'owner') ON CONFLICT DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.pos_provision_admin(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pos_provision_admin(uuid) TO service_role;
GRANT USAGE,SELECT ON SEQUENCE public.staff_code_seq TO authenticated,service_role;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Reporting views obey the querying role's RLS (Postgres 15+).
CREATE VIEW public.inventory_on_hand WITH(security_invoker=true) AS
 SELECT i.id,i.name,i.base_unit,i.reorder_level,coalesce(sum(m.quantity_delta),0) AS on_hand,coalesce(sum(m.quantity_delta),0)<=i.reorder_level AS low_stock
 FROM public.inventory_items i LEFT JOIN public.stock_movements m ON m.inventory_item_id=i.id GROUP BY i.id;
CREATE VIEW public.invoice_payment_summary WITH(security_invoker=true) AS
 SELECT i.id,i.invoice_number,i.total,coalesce(p.paid,0) AS paid,coalesce(r.refunded,0) AS refunded,i.total-coalesce(p.paid,0)+coalesce(r.refunded,0) AS outstanding
 FROM public.invoices i LEFT JOIN(SELECT invoice_id,sum(amount) paid FROM public.payments WHERE status='confirmed' GROUP BY invoice_id) p ON p.invoice_id=i.id
 LEFT JOIN(SELECT p.invoice_id,sum(r.amount) refunded FROM public.refunds r JOIN public.payments p ON p.id=r.payment_id WHERE r.status='confirmed' GROUP BY p.invoice_id) r ON r.invoice_id=i.id;
CREATE VIEW public.daily_sales_summary WITH(security_invoker=true) AS
 SELECT (issued_at AT TIME ZONE 'Asia/Kolkata')::date AS business_date,count(*) AS invoice_count,sum(subtotal) AS subtotal,sum(tax) AS tax,sum(discount) AS discounts,sum(total) AS gross_billed
 FROM public.invoices WHERE status IN ('issued','part_paid','paid','refunded') AND issued_at IS NOT NULL GROUP BY 1;
REVOKE ALL ON public.inventory_on_hand,public.invoice_payment_summary,public.daily_sales_summary FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.inventory_on_hand,public.invoice_payment_summary,public.daily_sales_summary TO authenticated,service_role;

DO $$ DECLARE t text;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
  FOREACH t IN ARRAY ARRAY['preparation_tickets','preparation_ticket_items','order_ready_notifications'] LOOP
   IF NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename=t) THEN
    EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',t);
   END IF;
  END LOOP;
 END IF;
END $$;
COMMIT;
