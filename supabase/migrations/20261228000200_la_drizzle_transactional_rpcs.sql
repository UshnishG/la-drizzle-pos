-- La Drizzle POS — Additive schema refinements & transactional business RPCs.
-- Apply AFTER 20260228072730_02034f3f-2513-4eba-be02-b280d86f9eed.sql
-- and 20261228000100_la_drizzle_pos_schema.sql.
-- Preserves all existing data; safe to apply on populated databases.

BEGIN;

-- ============================================================================
-- 1. ADDITIVE COLUMNS FOR COMPLETE RESTAURANT & BAR WORKFLOWS
-- ============================================================================

ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS fssai_number text,
  ADD COLUMN IF NOT EXISTS upi_vpa text,
  ADD COLUMN IF NOT EXISTS default_tax_profile_id uuid REFERENCES public.tax_profiles(id),
  ADD COLUMN IF NOT EXISTS receipt_width text NOT NULL DEFAULT '80mm' CHECK (receipt_width IN ('58mm','80mm','A4')),
  ADD COLUMN IF NOT EXISTS auto_deduct_inventory boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS guest_qr_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS dietary_type text NOT NULL DEFAULT 'veg' CHECK (dietary_type IN ('veg','non_veg','egg','vegan')),
  ADD COLUMN IF NOT EXISTS prep_time_minutes int NOT NULL DEFAULT 15 CHECK (prep_time_minutes > 0),
  ADD COLUMN IF NOT EXISTS sort_order int NOT NULL DEFAULT 0;

ALTER TABLE public.promotions
  ADD COLUMN IF NOT EXISTS min_order_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  ADD COLUMN IF NOT EXISTS max_discount_amount numeric(12,2) CHECK (max_discount_amount IS NULL OR max_discount_amount >= 0);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS customer_phone text,
  ADD COLUMN IF NOT EXISTS delivery_address text,
  ADD COLUMN IF NOT EXISTS held_reason text,
  ADD COLUMN IF NOT EXISTS round_off numeric(12,2) NOT NULL DEFAULT 0;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS invoice_prefix_snapshot text,
  ADD COLUMN IF NOT EXISTS display_number text,
  ADD COLUMN IF NOT EXISTS tip_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tip_amount >= 0),
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS discount_type text NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none','flat','percentage')),
  ADD COLUMN IF NOT EXISTS discount_value numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0);

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','gateway')),
  ADD COLUMN IF NOT EXISTS provider_status text,
  ADD COLUMN IF NOT EXISTS tip_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tip_amount >= 0),
  ADD COLUMN IF NOT EXISTS notes text;

ALTER TABLE public.staff_login_attempts
  ADD COLUMN IF NOT EXISTS attempted_code text;

ALTER TABLE public.preparation_tickets
  ADD COLUMN IF NOT EXISTS is_refire boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS refire_of_ticket_id uuid REFERENCES public.preparation_tickets(id),
  ADD COLUMN IF NOT EXISTS refire_reason text;

ALTER TABLE public.table_visits
  ADD COLUMN IF NOT EXISTS notes text;

-- Allow invoices/payments to be linked from orders cleanly for reporting
CREATE INDEX IF NOT EXISTS invoices_visit_idx ON public.invoices(visit_id);
CREATE INDEX IF NOT EXISTS invoice_lines_order_item_idx ON public.invoice_lines(order_item_id);
CREATE INDEX IF NOT EXISTS invoice_lines_invoice_idx ON public.invoice_lines(invoice_id);
CREATE INDEX IF NOT EXISTS table_requests_status_idx ON public.table_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS table_requests_visit_idx ON public.table_requests(visit_id);
CREATE INDEX IF NOT EXISTS liquor_bottles_item_status_idx ON public.liquor_bottles(inventory_item_id, status);
CREATE INDEX IF NOT EXISTS reservations_date_idx ON public.reservations(reserved_for, status);
CREATE INDEX IF NOT EXISTS expenses_date_idx ON public.expenses(expense_date DESC);
CREATE INDEX IF NOT EXISTS cash_movements_shift_idx ON public.cash_movements(shift_id, created_at);
CREATE INDEX IF NOT EXISTS refunds_payment_idx ON public.refunds(payment_id);
CREATE INDEX IF NOT EXISTS pos_sessions_active_idx ON public.pos_sessions(device_id, ended_at, expires_at);

-- Helper: assert caller is either service_role OR authenticated admin
CREATE OR REPLACE FUNCTION public.pos_assert_admin_or_service() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN;
  END IF;
  IF public.pos_is_admin() THEN
    RETURN;
  END IF;
  RAISE EXCEPTION 'Administrator authorization required';
END;
$$;
REVOKE ALL ON FUNCTION public.pos_assert_admin_or_service() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_assert_admin_or_service() TO authenticated, service_role;

-- Helper: compute effective tax breakdown for a tax profile & base amount
CREATE OR REPLACE FUNCTION public.pos_compute_tax(
  p_tax_profile_id uuid,
  p_taxable_amount numeric
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_profile public.tax_profiles%ROWTYPE;
  v_rates jsonb := '[]'::jsonb;
  v_total_rate numeric := 0;
  v_total_tax numeric := 0;
  v_cgst numeric := 0;
  v_sgst numeric := 0;
  v_vat numeric := 0;
  v_base numeric;
  v_rate_row record;
  v_amt numeric;
BEGIN
  IF p_tax_profile_id IS NULL OR coalesce(p_taxable_amount, 0) <= 0 THEN
    RETURN jsonb_build_object(
      'profile_id', NULL, 'profile_name', 'No Tax', 'inclusive', false,
      'total_rate', 0, 'taxable_base', round(coalesce(p_taxable_amount, 0), 2),
      'total_tax', 0, 'cgst', 0, 'sgst', 0, 'vat', 0, 'rates', '[]'::jsonb
    );
  END IF;

  SELECT * INTO v_profile FROM public.tax_profiles WHERE id = p_tax_profile_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'profile_id', NULL, 'profile_name', 'No Tax', 'inclusive', false,
      'total_rate', 0, 'taxable_base', round(coalesce(p_taxable_amount, 0), 2),
      'total_tax', 0, 'cgst', 0, 'sgst', 0, 'vat', 0, 'rates', '[]'::jsonb
    );
  END IF;

  SELECT coalesce(sum(r.rate), 0) INTO v_total_rate
  FROM public.tax_rates r
  WHERE r.tax_profile_id = v_profile.id
    AND r.effective_from <= now()
    AND (r.effective_until IS NULL OR r.effective_until > now());

  IF v_profile.inclusive AND v_total_rate > 0 THEN
    v_base := round(p_taxable_amount / (1 + (v_total_rate / 100.0)), 2);
  ELSE
    v_base := round(p_taxable_amount, 2);
  END IF;

  FOR v_rate_row IN
    SELECT r.name, r.rate
    FROM public.tax_rates r
    WHERE r.tax_profile_id = v_profile.id
      AND r.effective_from <= now()
      AND (r.effective_until IS NULL OR r.effective_until > now())
    ORDER BY r.name
  LOOP
    v_amt := round(v_base * (v_rate_row.rate / 100.0), 2);
    v_total_tax := v_total_tax + v_amt;
    IF upper(v_rate_row.name) LIKE '%CGST%' THEN
      v_cgst := v_cgst + v_amt;
    ELSIF upper(v_rate_row.name) LIKE '%SGST%' THEN
      v_sgst := v_sgst + v_amt;
    ELSIF upper(v_rate_row.name) LIKE '%VAT%' THEN
      v_vat := v_vat + v_amt;
    END IF;
    v_rates := v_rates || jsonb_build_array(jsonb_build_object(
      'name', v_rate_row.name, 'rate', v_rate_row.rate, 'amount', v_amt
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'profile_id', v_profile.id,
    'profile_name', v_profile.name,
    'inclusive', v_profile.inclusive,
    'total_rate', v_total_rate,
    'taxable_base', v_base,
    'total_tax', round(v_total_tax, 2),
    'cgst', round(v_cgst, 2),
    'sgst', round(v_sgst, 2),
    'vat', round(v_vat, 2),
    'rates', v_rates
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_compute_tax(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_compute_tax(uuid, numeric) TO authenticated, service_role;

-- ============================================================================
-- 2. STAFF, SHIFTS, DEVICES & LOGIN AUDIT RPCS
-- ============================================================================

-- Safe failed login recorder (called by Edge Function on separate tx)
CREATE OR REPLACE FUNCTION public.pos_record_failed_login(
  p_device_id uuid DEFAULT NULL,
  p_attempted_code text DEFAULT NULL,
  p_reason text DEFAULT 'Invalid credentials'
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_staff_id uuid;
  v_dev_exists uuid;
BEGIN
  IF p_device_id IS NOT NULL THEN
    SELECT id INTO v_dev_exists FROM public.pos_devices WHERE id = p_device_id;
  END IF;
  IF p_attempted_code IS NOT NULL AND length(trim(p_attempted_code)) > 0 THEN
    SELECT id INTO v_staff_id FROM public.staff_members WHERE staff_code = upper(trim(p_attempted_code));
  END IF;
  INSERT INTO public.staff_login_attempts(device_id, staff_id, attempted_code, success, reason)
  VALUES (v_dev_exists, v_staff_id, left(coalesce(p_attempted_code, ''), 20), false, left(coalesce(p_reason, 'failed'), 200));
END;
$$;
REVOKE ALL ON FUNCTION public.pos_record_failed_login(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_record_failed_login(uuid, text, text) TO service_role;

-- Trigger: auto-open staff_shift on staff session start, close on end
CREATE OR REPLACE FUNCTION public.pos_sync_staff_shift() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.station = 'staff' AND NEW.staff_id IS NOT NULL THEN
    INSERT INTO public.staff_shifts(staff_id, session_id, started_at)
    VALUES (NEW.staff_id, NEW.id, NEW.started_at);
  ELSIF TG_OP = 'UPDATE' AND OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL THEN
    UPDATE public.staff_shifts
    SET ended_at = NEW.ended_at
    WHERE session_id = NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS pos_sync_staff_shift_trg ON public.pos_sessions;
CREATE TRIGGER pos_sync_staff_shift_trg
  AFTER INSERT OR UPDATE OF ended_at ON public.pos_sessions
  FOR EACH ROW EXECUTE FUNCTION public.pos_sync_staff_shift();

-- Public self-registration request (called via Edge Function / service_role)
CREATE OR REPLACE FUNCTION public.pos_submit_staff_request(
  p_full_name text,
  p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_req public.staff_registration_requests%ROWTYPE;
BEGIN
  IF length(trim(coalesce(p_full_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Full name must be at least 2 characters';
  END IF;
  INSERT INTO public.staff_registration_requests(full_name, phone, email, notes, status)
  VALUES (trim(p_full_name), nullif(trim(coalesce(p_phone,'')), ''), nullif(lower(trim(coalesce(p_email,''))), ''), nullif(trim(coalesce(p_notes,'')), ''), 'pending')
  RETURNING * INTO v_req;
  RETURN jsonb_build_object(
    'id', v_req.id, 'full_name', v_req.full_name, 'status', v_req.status, 'requested_at', v_req.requested_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_submit_staff_request(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_submit_staff_request(text, text, text, text) TO service_role;

-- Admin: create staff directly with auto or custom code
CREATE OR REPLACE FUNCTION public.pos_admin_create_staff(
  p_full_name text,
  p_staff_code text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_assigned_section text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_code text;
  v_staff public.staff_members%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF length(trim(coalesce(p_full_name, ''))) < 2 THEN RAISE EXCEPTION 'Full name is required'; END IF;
  v_code := upper(trim(coalesce(p_staff_code, '')));
  IF v_code = '' THEN
    v_code := public.next_staff_code();
  ELSIF v_code !~ '^[A-Z][A-Z0-9-]{1,19}$' THEN
    RAISE EXCEPTION 'Staff code must start with a letter and contain 2-20 uppercase letters, digits, or hyphens';
  END IF;
  INSERT INTO public.staff_members(staff_code, full_name, phone, email, assigned_section, status, created_by)
  VALUES (v_code, trim(p_full_name), nullif(trim(coalesce(p_phone,'')),''), nullif(lower(trim(coalesce(p_email,''))),''), nullif(trim(coalesce(p_assigned_section,'')),''), 'active', auth.uid())
  RETURNING * INTO v_staff;
  RETURN to_jsonb(v_staff);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_create_staff(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_create_staff(text, text, text, text, text) TO authenticated;

-- Admin: approve pending registration request
CREATE OR REPLACE FUNCTION public.pos_approve_staff_request(
  p_request_id uuid,
  p_custom_code text DEFAULT NULL,
  p_assigned_section text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_req public.staff_registration_requests%ROWTYPE;
  v_staff jsonb;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  SELECT * INTO STRICT v_req FROM public.staff_registration_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Request has already been processed'; END IF;
  v_staff := public.pos_admin_create_staff(v_req.full_name, p_custom_code, v_req.phone, v_req.email, p_assigned_section);
  UPDATE public.staff_registration_requests
  SET status = 'approved', staff_id = (v_staff->>'id')::uuid, reviewed_by = auth.uid(), reviewed_at = now(),
      notes = coalesce(nullif(trim(coalesce(p_notes,'')), ''), notes)
  WHERE id = p_request_id;
  RETURN v_staff;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_approve_staff_request(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_approve_staff_request(uuid, text, text, text) TO authenticated;

-- Admin: reject pending registration request
CREATE OR REPLACE FUNCTION public.pos_reject_staff_request(
  p_request_id uuid,
  p_notes text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_req public.staff_registration_requests%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  SELECT * INTO STRICT v_req FROM public.staff_registration_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Request has already been processed'; END IF;
  UPDATE public.staff_registration_requests
  SET status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(),
      notes = coalesce(nullif(trim(coalesce(p_notes,'')), ''), notes)
  WHERE id = p_request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_reject_staff_request(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_reject_staff_request(uuid, text) TO authenticated;

-- Admin: update staff; automatically revokes active sessions on code change or deactivation
CREATE OR REPLACE FUNCTION public.pos_admin_update_staff(
  p_staff_id uuid,
  p_full_name text DEFAULT NULL,
  p_staff_code text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_assigned_section text DEFAULT NULL,
  p_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_old public.staff_members%ROWTYPE;
  v_new public.staff_members%ROWTYPE;
  v_code text;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  SELECT * INTO STRICT v_old FROM public.staff_members WHERE id = p_staff_id FOR UPDATE;
  v_code := coalesce(nullif(upper(trim(coalesce(p_staff_code, ''))), ''), v_old.staff_code);
  IF v_code !~ '^[A-Z][A-Z0-9-]{1,19}$' THEN RAISE EXCEPTION 'Invalid staff code format'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('active','inactive','pending') THEN RAISE EXCEPTION 'Invalid status'; END IF;

  UPDATE public.staff_members
  SET full_name = coalesce(nullif(trim(coalesce(p_full_name,'')),''), full_name),
      staff_code = v_code,
      phone = CASE WHEN p_phone IS NULL THEN phone ELSE nullif(trim(p_phone),'') END,
      email = CASE WHEN p_email IS NULL THEN email ELSE nullif(lower(trim(p_email)),'') END,
      assigned_section = CASE WHEN p_assigned_section IS NULL THEN assigned_section ELSE nullif(trim(p_assigned_section),'') END,
      status = coalesce(p_status, status),
      updated_at = now()
  WHERE id = p_staff_id
  RETURNING * INTO v_new;

  -- Revoke sessions immediately if code changed or deactivated
  IF v_new.staff_code <> v_old.staff_code OR v_new.status <> 'active' THEN
    UPDATE public.pos_sessions SET ended_at = coalesce(ended_at, now())
    WHERE staff_id = p_staff_id AND ended_at IS NULL;
  END IF;

  RETURN to_jsonb(v_new);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_update_staff(uuid, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_update_staff(uuid, text, text, text, text, text, text) TO authenticated;

-- Admin: toggle device active status (revokes active sessions when deactivated)
CREATE OR REPLACE FUNCTION public.pos_admin_set_device_active(
  p_device_id uuid,
  p_is_active boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_dev public.pos_devices%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  UPDATE public.pos_devices SET is_active = p_is_active WHERE id = p_device_id RETURNING * INTO STRICT v_dev;
  IF NOT p_is_active THEN
    UPDATE public.pos_sessions SET ended_at = coalesce(ended_at, now())
    WHERE device_id = p_device_id AND ended_at IS NULL;
  END IF;
  RETURN to_jsonb(v_dev);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_set_device_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_set_device_active(uuid, boolean) TO authenticated;

-- ============================================================================
-- 3. TABLE VISITS, TRANSFERS, MERGES & QR ROTATION
-- ============================================================================

CREATE OR REPLACE FUNCTION public.pos_open_table_visit(
  p_table_id uuid,
  p_guest_count int DEFAULT 2,
  p_customer_id uuid DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_table public.tables%ROWTYPE;
  v_visit public.table_visits%ROWTYPE;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  SELECT * INTO STRICT v_table FROM public.tables WHERE id = p_table_id FOR UPDATE;
  IF NOT v_table.is_active THEN RAISE EXCEPTION 'Table is inactive'; END IF;

  SELECT * INTO v_visit FROM public.table_visits WHERE table_id = p_table_id AND closed_at IS NULL;
  IF FOUND THEN
    RETURN to_jsonb(v_visit);
  END IF;

  INSERT INTO public.table_visits(table_id, staff_id, customer_id, guest_count, notes)
  VALUES (p_table_id, p_staff_id, p_customer_id, greatest(1, coalesce(p_guest_count, 1)), nullif(trim(coalesce(p_notes,'')),''))
  RETURNING * INTO v_visit;

  UPDATE public.tables SET status = 'occupied' WHERE id = p_table_id;
  RETURN to_jsonb(v_visit);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_open_table_visit(uuid, int, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_open_table_visit(uuid, int, uuid, uuid, text) TO authenticated, service_role;

-- Strictly never frees a table with open orders or unpaid invoices
CREATE OR REPLACE FUNCTION public.pos_close_table_visit_if_clear(
  p_table_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_open_orders int;
  v_unpaid_invoices int;
  v_visit public.table_visits%ROWTYPE;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  PERFORM 1 FROM public.tables WHERE id = p_table_id FOR UPDATE;

  SELECT count(*) INTO v_open_orders
  FROM public.orders
  WHERE table_id = p_table_id AND status NOT IN ('paid','cancelled');

  SELECT count(*) INTO v_unpaid_invoices
  FROM public.invoices i
  JOIN public.table_visits tv ON tv.id = i.visit_id
  WHERE tv.table_id = p_table_id AND tv.closed_at IS NULL
    AND i.status IN ('draft','issued','part_paid');

  IF v_open_orders > 0 OR v_unpaid_invoices > 0 THEN
    RETURN false;
  END IF;

  SELECT * INTO v_visit FROM public.table_visits WHERE table_id = p_table_id AND closed_at IS NULL;
  IF FOUND THEN
    UPDATE public.table_visits SET closed_at = now() WHERE id = v_visit.id;
  END IF;
  UPDATE public.tables SET status = 'available' WHERE id = p_table_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_close_table_visit_if_clear(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_close_table_visit_if_clear(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_transfer_table(
  p_from_table_id uuid,
  p_to_table_id uuid,
  p_action text, -- 'move' | 'merge'
  p_reason text DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_from_visit public.table_visits%ROWTYPE;
  v_to_visit public.table_visits%ROWTYPE;
  v_from_num int;
  v_to_num int;
  v_moved_orders int := 0;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  IF p_from_table_id = p_to_table_id THEN RAISE EXCEPTION 'Source and destination tables must differ'; END IF;
  IF p_action NOT IN ('move','merge') THEN RAISE EXCEPTION 'Action must be move or merge'; END IF;

  -- Lock in deterministic order to avoid deadlocks
  PERFORM 1 FROM public.tables WHERE id IN (p_from_table_id, p_to_table_id) ORDER BY id FOR UPDATE;
  SELECT number INTO STRICT v_from_num FROM public.tables WHERE id = p_from_table_id;
  SELECT number INTO STRICT v_to_num FROM public.tables WHERE id = p_to_table_id;

  SELECT * INTO v_from_visit FROM public.table_visits WHERE table_id = p_from_table_id AND closed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source table % has no active visit', v_from_num; END IF;

  SELECT * INTO v_to_visit FROM public.table_visits WHERE table_id = p_to_table_id AND closed_at IS NULL;
  IF p_action = 'move' AND FOUND THEN
    RAISE EXCEPTION 'Destination table % is already occupied. Use merge instead.', v_to_num;
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.table_visits(table_id, staff_id, customer_id, guest_count, notes)
    VALUES (p_to_table_id, coalesce(p_staff_id, v_from_visit.staff_id), v_from_visit.customer_id, v_from_visit.guest_count, 'Moved from Table ' || v_from_num)
    RETURNING * INTO v_to_visit;
  ELSE
    UPDATE public.table_visits
    SET guest_count = coalesce(guest_count, 0) + coalesce(v_from_visit.guest_count, 0)
    WHERE id = v_to_visit.id;
  END IF;

  UPDATE public.orders
  SET table_id = p_to_table_id, visit_id = v_to_visit.id
  WHERE table_id = p_from_table_id AND status NOT IN ('paid','cancelled');
  GET DIAGNOSTICS v_moved_orders = ROW_COUNT;

  UPDATE public.invoices
  SET visit_id = v_to_visit.id
  WHERE visit_id = v_from_visit.id AND status IN ('draft','issued','part_paid');

  UPDATE public.table_requests
  SET table_id = p_to_table_id, visit_id = v_to_visit.id
  WHERE visit_id = v_from_visit.id AND status = 'pending';

  UPDATE public.table_visits SET closed_at = now() WHERE id = v_from_visit.id;
  UPDATE public.tables SET status = 'available' WHERE id = p_from_table_id;
  UPDATE public.tables SET status = 'occupied' WHERE id = p_to_table_id;

  INSERT INTO public.table_transfers(visit_id, from_table_id, to_table_id, action, staff_id, reason)
  VALUES (v_to_visit.id, p_from_table_id, p_to_table_id, p_action, p_staff_id, nullif(trim(coalesce(p_reason,'')),''));

  RETURN jsonb_build_object(
    'action', p_action, 'from_table', v_from_num, 'to_table', v_to_num,
    'to_visit_id', v_to_visit.id, 'moved_orders', v_moved_orders
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_transfer_table(uuid, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_transfer_table(uuid, uuid, text, text, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_rotate_table_qr(p_table_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_token uuid := gen_random_uuid();
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  UPDATE public.tables SET qr_token = v_token WHERE id = p_table_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Table not found'; END IF;
  RETURN v_token;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_rotate_table_qr(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_rotate_table_qr(uuid) TO authenticated;

-- ============================================================================
-- 4. INVENTORY, RECIPES & LIQUOR BOTTLE MANAGEMENT
-- ============================================================================

CREATE OR REPLACE FUNCTION public.pos_record_stock_movement(
  p_inventory_item_id uuid,
  p_movement_type text,
  p_quantity_delta numeric,
  p_notes text DEFAULT NULL,
  p_unit_cost numeric DEFAULT NULL,
  p_lot_id uuid DEFAULT NULL,
  p_order_item_id uuid DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_existing public.stock_movements%ROWTYPE;
  v_row public.stock_movements%ROWTYPE;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  IF p_quantity_delta = 0 THEN RAISE EXCEPTION 'Quantity delta cannot be zero'; END IF;
  IF p_movement_type IN ('sale','waste','spill','complimentary') AND p_quantity_delta > 0 THEN
    RAISE EXCEPTION 'Outgoing movement % must have a negative quantity_delta', p_movement_type;
  END IF;
  IF p_movement_type IN ('opening','purchase','return') AND p_quantity_delta < 0 THEN
    RAISE EXCEPTION 'Incoming movement % must have a positive quantity_delta', p_movement_type;
  END IF;

  SELECT * INTO v_existing FROM public.stock_movements WHERE idempotency_key = v_key;
  IF FOUND THEN RETURN to_jsonb(v_existing); END IF;

  INSERT INTO public.stock_movements(
    inventory_item_id, lot_id, order_item_id, staff_id, admin_id,
    movement_type, quantity_delta, notes, unit_cost, idempotency_key
  ) VALUES (
    p_inventory_item_id, p_lot_id, p_order_item_id, p_staff_id, auth.uid(),
    p_movement_type, round(p_quantity_delta, 3), nullif(trim(coalesce(p_notes,'')),''), p_unit_cost, v_key
  ) RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_record_stock_movement(uuid, text, numeric, text, numeric, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_record_stock_movement(uuid, text, numeric, text, numeric, uuid, uuid, uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_open_liquor_bottle(
  p_inventory_item_id uuid,
  p_bottle_volume_ml numeric DEFAULT 750,
  p_lot_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_item public.inventory_items%ROWTYPE;
  v_bottle public.liquor_bottles%ROWTYPE;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  SELECT * INTO STRICT v_item FROM public.inventory_items WHERE id = p_inventory_item_id;
  IF NOT v_item.is_alcohol OR v_item.base_unit <> 'ml' THEN
    RAISE EXCEPTION 'Inventory item must be alcohol tracked in ml';
  END IF;
  IF p_bottle_volume_ml <= 0 THEN RAISE EXCEPTION 'Bottle volume must be positive'; END IF;

  INSERT INTO public.liquor_bottles(inventory_item_id, lot_id, bottle_volume_ml, status, opened_at)
  VALUES (p_inventory_item_id, p_lot_id, p_bottle_volume_ml, 'open', now())
  RETURNING * INTO v_bottle;

  RETURN to_jsonb(v_bottle) || jsonb_build_object('remaining_ml', p_bottle_volume_ml);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_open_liquor_bottle(uuid, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_open_liquor_bottle(uuid, numeric, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_record_liquor_pour(
  p_bottle_id uuid,
  p_volume_ml numeric,
  p_order_item_id uuid DEFAULT NULL,
  p_movement_type text DEFAULT 'sale',
  p_notes text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_bottle public.liquor_bottles%ROWTYPE;
  v_existing_mov public.stock_movements%ROWTYPE;
  v_poured numeric;
  v_remaining numeric;
  v_mov public.stock_movements%ROWTYPE;
  v_pour public.liquor_pours%ROWTYPE;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  IF p_volume_ml <= 0 THEN RAISE EXCEPTION 'Pour volume must be positive'; END IF;
  IF p_movement_type NOT IN ('sale','waste','spill','complimentary') THEN
    RAISE EXCEPTION 'Invalid pour movement type';
  END IF;

  -- Check idempotency FIRST before checking remaining volume
  SELECT * INTO v_existing_mov FROM public.stock_movements WHERE idempotency_key = v_key;
  IF FOUND THEN
    SELECT * INTO v_bottle FROM public.liquor_bottles WHERE id = p_bottle_id;
    SELECT coalesce(sum(volume_ml), 0) INTO v_poured FROM public.liquor_pours WHERE bottle_id = p_bottle_id;
    RETURN jsonb_build_object(
      'idempotent_replay', true,
      'stock_movement_id', v_existing_mov.id,
      'bottle_id', p_bottle_id,
      'remaining_ml', round(v_bottle.bottle_volume_ml - v_poured, 3),
      'status', v_bottle.status
    );
  END IF;

  SELECT * INTO STRICT v_bottle FROM public.liquor_bottles WHERE id = p_bottle_id FOR UPDATE;
  IF v_bottle.status = 'sealed' THEN
    UPDATE public.liquor_bottles SET status = 'open', opened_at = coalesce(opened_at, now()) WHERE id = p_bottle_id;
    v_bottle.status := 'open';
  ELSIF v_bottle.status IN ('empty','discarded') THEN
    RAISE EXCEPTION 'Bottle is already %', v_bottle.status;
  END IF;

  SELECT coalesce(sum(volume_ml), 0) INTO v_poured FROM public.liquor_pours WHERE bottle_id = p_bottle_id;
  v_remaining := round(v_bottle.bottle_volume_ml - v_poured, 3);
  IF p_volume_ml > v_remaining THEN
    RAISE EXCEPTION 'Insufficient liquor in bottle: remaining % ml, requested % ml', v_remaining, p_volume_ml;
  END IF;

  INSERT INTO public.stock_movements(
    inventory_item_id, lot_id, order_item_id, staff_id, admin_id,
    movement_type, quantity_delta, notes, idempotency_key
  ) VALUES (
    v_bottle.inventory_item_id, v_bottle.lot_id, p_order_item_id, p_staff_id, auth.uid(),
    p_movement_type, -round(p_volume_ml, 3), coalesce(p_notes, 'Liquor pour ' || p_volume_ml || 'ml'), v_key
  ) RETURNING * INTO v_mov;

  INSERT INTO public.liquor_pours(bottle_id, stock_movement_id, volume_ml)
  VALUES (p_bottle_id, v_mov.id, round(p_volume_ml, 3))
  RETURNING * INTO v_pour;

  v_remaining := round(v_remaining - p_volume_ml, 3);
  IF v_remaining <= 0 THEN
    UPDATE public.liquor_bottles SET status = 'empty', closed_at = now() WHERE id = p_bottle_id;
    v_bottle.status := 'empty';
  END IF;

  RETURN jsonb_build_object(
    'idempotent_replay', false,
    'pour_id', v_pour.id,
    'stock_movement_id', v_mov.id,
    'bottle_id', p_bottle_id,
    'poured_ml', round(p_volume_ml, 3),
    'remaining_ml', v_remaining,
    'status', v_bottle.status
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_record_liquor_pour(uuid, numeric, uuid, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_record_liquor_pour(uuid, numeric, uuid, text, text, uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_deduct_recipe_for_order_item(
  p_order_item_id uuid,
  p_staff_id uuid DEFAULT NULL
) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_oi public.order_items%ROWTYPE;
  v_rc record;
  v_count int := 0;
  v_key uuid;
  v_qty numeric;
BEGIN
  SELECT * INTO STRICT v_oi FROM public.order_items WHERE id = p_order_item_id;
  IF v_oi.is_void THEN RETURN 0; END IF;

  FOR v_rc IN
    SELECT rc.id, rc.inventory_item_id, rc.quantity
    FROM public.recipe_components rc
    WHERE rc.menu_item_id = v_oi.menu_item_id
      AND (
        (v_oi.variant_id IS NOT NULL AND rc.variant_id = v_oi.variant_id)
        OR (v_oi.variant_id IS NULL AND rc.variant_id IS NULL)
        OR (rc.variant_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM public.recipe_components r2
          WHERE r2.menu_item_id = v_oi.menu_item_id AND r2.variant_id = v_oi.variant_id
            AND r2.inventory_item_id = rc.inventory_item_id
        ))
      )
  LOOP
    v_qty := round(v_rc.quantity * v_oi.quantity, 3);
    -- Deterministic idempotency key from order_item + recipe_component
    v_key := md5(v_oi.id::text || ':' || v_rc.id::text || ':sale')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.stock_movements WHERE idempotency_key = v_key) THEN
      INSERT INTO public.stock_movements(
        inventory_item_id, order_item_id, staff_id, admin_id,
        movement_type, quantity_delta, notes, idempotency_key
      ) VALUES (
        v_rc.inventory_item_id, v_oi.id, p_staff_id, auth.uid(),
        'sale', -v_qty, 'Recipe deduction: ' || coalesce(v_oi.item_name_snapshot, 'item'), v_key
      );
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_deduct_recipe_for_order_item(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_deduct_recipe_for_order_item(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_receive_purchase_order(
  p_purchase_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_po public.purchase_orders%ROWTYPE;
  v_pi record;
  v_lot_id uuid;
  v_received int := 0;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  SELECT * INTO STRICT v_po FROM public.purchase_orders WHERE id = p_purchase_id FOR UPDATE;
  IF v_po.status = 'received' THEN RAISE EXCEPTION 'Purchase order already received'; END IF;
  IF v_po.status = 'cancelled' THEN RAISE EXCEPTION 'Purchase order is cancelled'; END IF;

  FOR v_pi IN SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id LOOP
    INSERT INTO public.inventory_lots(inventory_item_id, purchase_item_id, lot_number, expiry_date)
    VALUES (v_pi.inventory_item_id, v_pi.id, v_pi.lot_number, v_pi.expiry_date)
    RETURNING id INTO v_lot_id;

    INSERT INTO public.stock_movements(
      inventory_item_id, lot_id, purchase_item_id, admin_id,
      movement_type, quantity_delta, unit_cost, notes, idempotency_key
    ) VALUES (
      v_pi.inventory_item_id, v_lot_id, v_pi.id, auth.uid(),
      'purchase', v_pi.quantity, v_pi.unit_cost, 'PO ' || coalesce(v_po.reference, left(v_po.id::text, 8)),
      md5('po:' || v_pi.id::text)::uuid
    ) ON CONFLICT (idempotency_key) DO NOTHING;
    v_received := v_received + 1;
  END LOOP;

  UPDATE public.purchase_orders SET status = 'received' WHERE id = p_purchase_id;
  RETURN jsonb_build_object('purchase_id', p_purchase_id, 'items_received', v_received);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_receive_purchase_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_receive_purchase_order(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_record_stock_count(
  p_inventory_item_id uuid,
  p_counted_quantity numeric,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_expected numeric;
  v_delta numeric;
  v_count public.stock_counts%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF p_counted_quantity < 0 THEN RAISE EXCEPTION 'Counted quantity cannot be negative'; END IF;
  SELECT coalesce(sum(quantity_delta), 0) INTO v_expected FROM public.stock_movements WHERE inventory_item_id = p_inventory_item_id;
  v_delta := round(p_counted_quantity - v_expected, 3);

  INSERT INTO public.stock_counts(inventory_item_id, expected_quantity, counted_quantity, counted_by, notes)
  VALUES (p_inventory_item_id, v_expected, p_counted_quantity, auth.uid(), nullif(trim(coalesce(p_notes,'')),''))
  RETURNING * INTO v_count;

  IF v_delta <> 0 THEN
    INSERT INTO public.stock_movements(inventory_item_id, admin_id, movement_type, quantity_delta, notes)
    VALUES (p_inventory_item_id, auth.uid(), 'adjustment', v_delta, coalesce(nullif(trim(coalesce(p_notes,'')),''), 'Stock count reconciliation'));
  END IF;

  RETURN to_jsonb(v_count) || jsonb_build_object('adjustment_delta', v_delta);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_record_stock_count(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_record_stock_count(uuid, numeric, text) TO authenticated;

-- ============================================================================
-- 5. TRANSACTIONAL ORDER SUBMISSION, AMENDMENTS, VOIDS & RE-FIRES
-- ============================================================================

-- Internal helper to recalculate order subtotal/tax/total from live non-void order_items snapshots
CREATE OR REPLACE FUNCTION public.pos_recalculate_order(p_order_id uuid) RETURNS public.orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_factor numeric := 1;
  v_cgst numeric := 0;
  v_sgst numeric := 0;
  v_vat numeric := 0;
  v_total_tax numeric := 0;
  v_grand numeric := 0;
  v_item record;
  v_line_base numeric;
  v_addon_sum numeric;
  v_tax_obj jsonb;
BEGIN
  SELECT * INTO STRICT v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;

  FOR v_item IN
    SELECT oi.id, oi.quantity, oi.unit_price, oi.tax_snapshot, oi.menu_item_id
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id AND NOT oi.is_void
  LOOP
    SELECT coalesce(sum(a.unit_price * a.quantity), 0) INTO v_addon_sum
    FROM public.order_item_addons a WHERE a.order_item_id = v_item.id;
    v_subtotal := v_subtotal + round((coalesce(v_item.unit_price, 0) + v_addon_sum) * v_item.quantity, 2);
  END LOOP;

  IF v_order.discount_type = 'flat' THEN
    v_discount := least(v_subtotal, greatest(0, coalesce(v_order.discount_value, 0)));
  ELSIF v_order.discount_type = 'percentage' THEN
    v_discount := round(v_subtotal * least(100, greatest(0, coalesce(v_order.discount_value, 0))) / 100.0, 2);
  ELSE
    v_discount := 0;
  END IF;

  IF v_subtotal > 0 THEN
    v_factor := greatest(0, (v_subtotal - v_discount) / v_subtotal);
  ELSE
    v_factor := 0;
  END IF;

  FOR v_item IN
    SELECT oi.id, oi.quantity, oi.unit_price, oi.tax_snapshot
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id AND NOT oi.is_void
  LOOP
    SELECT coalesce(sum(a.unit_price * a.quantity), 0) INTO v_addon_sum
    FROM public.order_item_addons a WHERE a.order_item_id = v_item.id;
    v_line_base := round((coalesce(v_item.unit_price, 0) + v_addon_sum) * v_item.quantity * v_factor, 2);
    v_tax_obj := v_item.tax_snapshot;
    IF v_tax_obj IS NOT NULL AND v_tax_obj ? 'profile_id' AND v_tax_obj->>'profile_id' IS NOT NULL THEN
      DECLARE
        v_rate numeric := coalesce((v_tax_obj->>'total_rate')::numeric, 0);
        v_incl boolean := coalesce((v_tax_obj->>'inclusive')::boolean, false);
        v_tbase numeric;
        v_r jsonb;
      BEGIN
        v_tbase := CASE WHEN v_incl AND v_rate > 0 THEN round(v_line_base / (1 + v_rate / 100.0), 2) ELSE v_line_base END;
        FOR v_r IN SELECT * FROM jsonb_array_elements(coalesce(v_tax_obj->'rates', '[]'::jsonb)) LOOP
          DECLARE
            v_ramt numeric := round(v_tbase * coalesce((v_r->>'rate')::numeric, 0) / 100.0, 2);
          BEGIN
            IF NOT v_incl THEN v_total_tax := v_total_tax + v_ramt; END IF;
            IF upper(coalesce(v_r->>'name','')) LIKE '%CGST%' THEN v_cgst := v_cgst + v_ramt;
            ELSIF upper(coalesce(v_r->>'name','')) LIKE '%SGST%' THEN v_sgst := v_sgst + v_ramt;
            ELSIF upper(coalesce(v_r->>'name','')) LIKE '%VAT%' THEN v_vat := v_vat + v_ramt;
            END IF;
          END;
        END LOOP;
      END;
    END IF;
  END LOOP;

  v_grand := round(greatest(0, (v_subtotal - v_discount) + v_total_tax), 2);

  UPDATE public.orders
  SET subtotal = round(v_subtotal, 2),
      discount_amount = round(v_discount, 2),
      cgst = round(v_cgst, 2),
      sgst = round(v_sgst, 2),
      vat = round(v_vat, 2),
      tax = round(v_total_tax, 2),
      total = v_grand
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_recalculate_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_recalculate_order(uuid) TO service_role;

-- Transactional Order Submit: server calculates ALL prices/taxes, single batch INSERT splits KOT/BOT once!
-- p_items format: [{"menu_item_id":"uuid","variant_id":"uuid|null","quantity":2,"special_instructions":"","addons":[{"addon_id":"uuid","quantity":1}]}]
CREATE OR REPLACE FUNCTION public.pos_submit_order(
  p_table_id uuid,
  p_items jsonb,
  p_order_type text DEFAULT 'dine_in',
  p_source text DEFAULT 'pos',
  p_session_id uuid DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_discount_type text DEFAULT 'none',
  p_discount_value numeric DEFAULT 0,
  p_notes text DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_delivery_address text DEFAULT NULL,
  p_is_tab boolean DEFAULT false,
  p_hold boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_existing public.orders%ROWTYPE;
  v_visit_id uuid;
  v_order public.orders%ROWTYPE;
  v_elem jsonb;
  v_mi public.menu_items%ROWTYPE;
  v_var public.menu_item_variants%ROWTYPE;
  v_addon public.menu_addons%ROWTYPE;
  v_addon_elem jsonb;
  v_qty int;
  v_unit_price numeric;
  v_tax_profile_id uuid;
  v_default_tax_id uuid;
  v_tax_snap jsonb;
  v_settings public.restaurant_settings%ROWTYPE;
  v_oi_id uuid;
  v_rows_to_insert jsonb := '[]'::jsonb;
  v_tickets jsonb := '[]'::jsonb;
  v_eff_staff_id uuid := p_staff_id;
  v_sess public.pos_sessions%ROWTYPE;
  v_created_oi record;
BEGIN
  PERFORM public.pos_assert_admin_or_service();

  -- Idempotency check
  SELECT * INTO v_existing FROM public.orders WHERE idempotency_key = v_key;
  IF FOUND THEN
    SELECT coalesce(jsonb_agg(to_jsonb(pt)), '[]'::jsonb) INTO v_tickets
    FROM public.preparation_tickets pt WHERE pt.order_id = v_existing.id;
    RETURN jsonb_build_object('order', to_jsonb(v_existing), 'tickets', v_tickets, 'idempotent_replay', true);
  END IF;

  IF p_order_type NOT IN ('dine_in','takeaway','delivery') THEN RAISE EXCEPTION 'Invalid order_type'; END IF;
  IF p_source NOT IN ('pos','table_qr','online','phone') THEN RAISE EXCEPTION 'Invalid source'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;

  IF p_session_id IS NOT NULL THEN
    SELECT * INTO STRICT v_sess FROM public.pos_sessions WHERE id = p_session_id;
    v_eff_staff_id := v_sess.staff_id;
    PERFORM set_config('app.pos_actor_session', p_session_id::text, true);
  END IF;

  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = true;
  v_default_tax_id := v_settings.default_tax_profile_id;

  IF p_order_type = 'dine_in' THEN
    IF p_table_id IS NULL THEN RAISE EXCEPTION 'Dine-in orders require a table'; END IF;
    PERFORM 1 FROM public.tables WHERE id = p_table_id FOR UPDATE;
    SELECT id INTO v_visit_id FROM public.table_visits WHERE table_id = p_table_id AND closed_at IS NULL;
    IF v_visit_id IS NULL THEN
      INSERT INTO public.table_visits(table_id, staff_id, customer_id, guest_count)
      VALUES (p_table_id, v_eff_staff_id, p_customer_id, 2)
      RETURNING id INTO v_visit_id;
    END IF;
    UPDATE public.tables SET status = 'occupied' WHERE id = p_table_id;
  END IF;

  -- Create parent order first (totals recalculated strictly after item insert)
  INSERT INTO public.orders(
    table_id, visit_id, staff_id, session_id, customer_id,
    order_type, source, status, idempotency_key,
    is_tab, tab_opened_at, discount_type, discount_value,
    notes, customer_name, customer_phone, delivery_address,
    created_by, subtotal, tax, total
  ) VALUES (
    p_table_id, v_visit_id, v_eff_staff_id, p_session_id, p_customer_id,
    p_order_type, p_source, CASE WHEN p_hold THEN 'held' ELSE 'pending' END, v_key,
    coalesce(p_is_tab, false), CASE WHEN p_is_tab THEN now() ELSE NULL END,
    coalesce(nullif(p_discount_type,''), 'none'), greatest(0, coalesce(p_discount_value, 0)),
    nullif(trim(coalesce(p_notes,'')),''), nullif(trim(coalesce(p_customer_name,'')),''),
    nullif(trim(coalesce(p_customer_phone,'')),''), nullif(trim(coalesce(p_delivery_address,'')),''),
    auth.uid(), 0, 0, 0
  ) RETURNING * INTO v_order;

  -- Validate and build batch JSONB using strictly DB-trusted prices & tax profiles
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := coalesce((v_elem->>'quantity')::int, 0);
    IF v_qty <= 0 OR v_qty > 500 THEN RAISE EXCEPTION 'Invalid item quantity: %', v_qty; END IF;

    SELECT * INTO STRICT v_mi FROM public.menu_items WHERE id = (v_elem->>'menu_item_id')::uuid;
    IF NOT v_mi.is_available OR v_mi.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Menu item "%" is currently unavailable', v_mi.name;
    END IF;

    v_var := NULL;
    IF nullif(v_elem->>'variant_id', '') IS NOT NULL THEN
      SELECT * INTO STRICT v_var
      FROM public.menu_item_variants
      WHERE id = (v_elem->>'variant_id')::uuid AND menu_item_id = v_mi.id;
      IF NOT v_var.is_available THEN
        RAISE EXCEPTION 'Variant "%" of "%" is unavailable', v_var.variant_name, v_mi.name;
      END IF;
      v_unit_price := v_var.price;
    ELSE
      v_unit_price := v_mi.price;
    END IF;

    v_tax_profile_id := coalesce(v_mi.tax_profile_id, v_default_tax_id);
    v_tax_snap := public.pos_compute_tax(v_tax_profile_id, v_unit_price);

    v_rows_to_insert := v_rows_to_insert || jsonb_build_array(jsonb_build_object(
      'menu_item_id', v_mi.id,
      'variant_id', v_var.id,
      'variant_name', v_var.variant_name,
      'unit_price', v_unit_price,
      'quantity', v_qty,
      'special_instructions', coalesce(trim(v_elem->>'special_instructions'), ''),
      'tax_type', v_mi.tax_type,
      'tax_snapshot', v_tax_snap,
      'addons', coalesce(v_elem->'addons', '[]'::jsonb)
    ));
  END LOOP;

  -- Single batch INSERT so trigger pos_create_tickets creates EXACTLY one KOT and/or one BOT!
  INSERT INTO public.order_items(
    order_id, menu_item_id, variant_id, variant_name, unit_price,
    quantity, special_instructions, status, tax_type, tax_snapshot, is_void
  )
  SELECT
    v_order.id,
    (x->>'menu_item_id')::uuid,
    nullif(x->>'variant_id', '')::uuid,
    nullif(x->>'variant_name', ''),
    (x->>'unit_price')::numeric,
    (x->>'quantity')::int,
    coalesce(x->>'special_instructions', ''),
    'pending',
    x->>'tax_type',
    coalesce(x->'tax_snapshot', '{}'::jsonb),
    false
  FROM jsonb_array_elements(v_rows_to_insert) AS x;

  -- Attach validated addons (if any) and run optional auto recipe deduction
  FOR v_created_oi IN
    SELECT id, menu_item_id, variant_id FROM public.order_items WHERE order_id = v_order.id ORDER BY created_at
  LOOP
    IF coalesce(v_settings.auto_deduct_inventory, true) THEN
      PERFORM public.pos_deduct_recipe_for_order_item(v_created_oi.id, v_eff_staff_id);
    END IF;
  END LOOP;

  -- Attach addons if passed (matched by menu_item_id + variant_id order)
  DECLARE
    v_idx int := 0;
    v_oi_arr uuid[];
  BEGIN
    SELECT array_agg(id ORDER BY created_at, id) INTO v_oi_arr FROM public.order_items WHERE order_id = v_order.id;
    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_rows_to_insert) LOOP
      v_idx := v_idx + 1;
      v_oi_id := v_oi_arr[v_idx];
      IF jsonb_array_length(coalesce(v_elem->'addons', '[]'::jsonb)) > 0 THEN
        FOR v_addon_elem IN SELECT * FROM jsonb_array_elements(v_elem->'addons') LOOP
          SELECT * INTO STRICT v_addon
          FROM public.menu_addons
          WHERE id = (v_addon_elem->>'addon_id')::uuid
            AND menu_item_id = (v_elem->>'menu_item_id')::uuid
            AND is_available;
          INSERT INTO public.order_item_addons(order_item_id, addon_id, name_snapshot, unit_price, quantity)
          VALUES (v_oi_id, v_addon.id, v_addon.name, v_addon.price, greatest(1, coalesce((v_addon_elem->>'quantity')::int, 1)));
        END LOOP;
      END IF;
    END LOOP;
  END;

  v_order := public.pos_recalculate_order(v_order.id);

  SELECT coalesce(jsonb_agg(to_jsonb(pt) ORDER BY pt.ticket_number), '[]'::jsonb) INTO v_tickets
  FROM public.preparation_tickets pt WHERE pt.order_id = v_order.id;

  RETURN jsonb_build_object('order', to_jsonb(v_order), 'tickets', v_tickets, 'idempotent_replay', false);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_submit_order(uuid, jsonb, text, text, uuid, uuid, uuid, text, numeric, text, uuid, text, text, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_submit_order(uuid, jsonb, text, text, uuid, uuid, uuid, text, numeric, text, uuid, text, text, text, boolean, boolean) TO authenticated, service_role;

-- Void an order item with reason & optional prepared-wastage stock reversal
CREATE OR REPLACE FUNCTION public.pos_void_order_item(
  p_order_item_id uuid,
  p_reason text,
  p_is_prepared_wastage boolean DEFAULT false,
  p_staff_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_oi public.order_items%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_mov record;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  IF length(trim(coalesce(p_reason, ''))) < 2 THEN RAISE EXCEPTION 'Void reason is required'; END IF;
  SELECT * INTO STRICT v_oi FROM public.order_items WHERE id = p_order_item_id FOR UPDATE;
  IF v_oi.is_void THEN RAISE EXCEPTION 'Item is already voided'; END IF;
  SELECT * INTO STRICT v_order FROM public.orders WHERE id = v_oi.order_id FOR UPDATE;
  IF v_order.status = 'paid' THEN RAISE EXCEPTION 'Cannot void items on a paid order. Use a refund instead.'; END IF;

  UPDATE public.order_items
  SET is_void = true,
      voided_at = now(),
      voided_by = auth.uid(),
      voided_staff_id = p_staff_id,
      void_reason = trim(p_reason)
  WHERE id = p_order_item_id;

  -- Reconcile stock movements linked to this order item
  FOR v_mov IN
    SELECT * FROM public.stock_movements
    WHERE order_item_id = p_order_item_id AND movement_type = 'sale'
  LOOP
    IF p_is_prepared_wastage THEN
      -- Reclassify as documented waste (leave net stock deducted, log waste note)
      INSERT INTO public.stock_movements(inventory_item_id, order_item_id, staff_id, admin_id, movement_type, quantity_delta, notes, idempotency_key)
      VALUES (v_mov.inventory_item_id, p_order_item_id, p_staff_id, auth.uid(), 'return', abs(v_mov.quantity_delta), 'Void reversal before waste: ' || trim(p_reason), md5(v_mov.id::text || ':void_ret')::uuid)
      ON CONFLICT (idempotency_key) DO NOTHING;
      INSERT INTO public.stock_movements(inventory_item_id, order_item_id, staff_id, admin_id, movement_type, quantity_delta, notes, idempotency_key)
      VALUES (v_mov.inventory_item_id, p_order_item_id, p_staff_id, auth.uid(), 'waste', -abs(v_mov.quantity_delta), 'Prepared wastage on void: ' || trim(p_reason), md5(v_mov.id::text || ':void_waste')::uuid)
      ON CONFLICT (idempotency_key) DO NOTHING;
    ELSE
      INSERT INTO public.stock_movements(inventory_item_id, order_item_id, staff_id, admin_id, movement_type, quantity_delta, notes, idempotency_key)
      VALUES (v_mov.inventory_item_id, p_order_item_id, p_staff_id, auth.uid(), 'return', abs(v_mov.quantity_delta), 'Void return to stock: ' || trim(p_reason), md5(v_mov.id::text || ':void_ret')::uuid)
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END LOOP;

  v_order := public.pos_recalculate_order(v_order.id);
  -- If all items in order are voided, cancel order
  IF NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id = v_order.id AND NOT is_void) THEN
    UPDATE public.orders SET status = 'cancelled' WHERE id = v_order.id RETURNING * INTO v_order;
  END IF;

  RETURN to_jsonb(v_order);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_void_order_item(uuid, text, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_void_order_item(uuid, text, boolean, uuid) TO authenticated, service_role;

-- Amend quantity or instructions on active order item
CREATE OR REPLACE FUNCTION public.pos_amend_order_item(
  p_order_item_id uuid,
  p_new_quantity int,
  p_special_instructions text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_oi public.order_items%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  IF p_new_quantity <= 0 OR p_new_quantity > 500 THEN RAISE EXCEPTION 'Quantity must be between 1 and 500'; END IF;
  SELECT * INTO STRICT v_oi FROM public.order_items WHERE id = p_order_item_id FOR UPDATE;
  IF v_oi.is_void THEN RAISE EXCEPTION 'Cannot edit a voided item'; END IF;
  SELECT * INTO STRICT v_order FROM public.orders WHERE id = v_oi.order_id FOR UPDATE;
  IF v_order.status IN ('paid','cancelled') THEN RAISE EXCEPTION 'Cannot edit a closed order'; END IF;

  UPDATE public.order_items
  SET quantity = p_new_quantity,
      special_instructions = coalesce(trim(p_special_instructions), special_instructions)
  WHERE id = p_order_item_id;

  v_order := public.pos_recalculate_order(v_order.id);
  RETURN to_jsonb(v_order);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_amend_order_item(uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_amend_order_item(uuid, int, text) TO authenticated, service_role;

-- Apply / update order discount (or promo code) server-side
CREATE OR REPLACE FUNCTION public.pos_update_order_discount(
  p_order_id uuid,
  p_discount_type text,
  p_discount_value numeric,
  p_coupon_code text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_promo public.promotions%ROWTYPE;
  v_dtype text := coalesce(nullif(p_discount_type,''), 'none');
  v_dval numeric := greatest(0, coalesce(p_discount_value, 0));
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  SELECT * INTO STRICT v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.status IN ('paid','cancelled') THEN RAISE EXCEPTION 'Cannot discount a closed order'; END IF;

  IF nullif(trim(coalesce(p_coupon_code,'')), '') IS NOT NULL THEN
    SELECT * INTO v_promo FROM public.promotions
    WHERE upper(coupon_code) = upper(trim(p_coupon_code)) AND is_active
      AND (starts_at IS NULL OR starts_at <= now())
      AND (ends_at IS NULL OR ends_at >= now());
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired coupon code'; END IF;
    IF v_order.subtotal < v_promo.min_order_amount THEN
      RAISE EXCEPTION 'Order subtotal must be at least ₹% for this coupon', v_promo.min_order_amount;
    END IF;
    v_dtype := v_promo.discount_type;
    v_dval := v_promo.value;
    IF v_promo.discount_type = 'percentage' AND v_promo.max_discount_amount IS NOT NULL THEN
      IF (v_order.subtotal * v_promo.value / 100.0) > v_promo.max_discount_amount THEN
        v_dtype := 'flat';
        v_dval := v_promo.max_discount_amount;
      END IF;
    END IF;
  END IF;

  IF v_dtype NOT IN ('none','flat','percentage') THEN RAISE EXCEPTION 'Invalid discount type'; END IF;
  IF v_dtype = 'percentage' AND v_dval > 100 THEN RAISE EXCEPTION 'Percentage discount cannot exceed 100 percent'; END IF;

  UPDATE public.orders SET discount_type = v_dtype, discount_value = v_dval WHERE id = p_order_id;
  v_order := public.pos_recalculate_order(p_order_id);
  RETURN to_jsonb(v_order);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_update_order_discount(uuid, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_update_order_discount(uuid, text, numeric, text) TO authenticated, service_role;

-- Sync parent order status from its active preparation tickets
CREATE OR REPLACE FUNCTION public.pos_sync_parent_order_status(p_order_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_next text;
  v_cur text;
BEGIN
  SELECT status INTO v_cur FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF v_cur IN ('paid','cancelled','held') THEN RETURN v_cur; END IF;
  SELECT CASE
    WHEN bool_and(status IN ('cancelled')) THEN 'cancelled'
    WHEN bool_and(status IN ('served','cancelled')) THEN 'served'
    WHEN bool_and(status IN ('ready','served','cancelled')) THEN 'ready'
    WHEN bool_and(status IN ('pending','cancelled')) THEN 'pending'
    ELSE 'preparing'
  END INTO v_next
  FROM public.order_items
  WHERE order_id = p_order_id AND NOT is_void;
  v_next := coalesce(v_next, 'pending');
  IF v_next <> v_cur THEN
    UPDATE public.orders SET status = v_next WHERE id = p_order_id;
  END IF;
  RETURN v_next;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_sync_parent_order_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_sync_parent_order_status(uuid) TO service_role;

-- Mark a preparation ticket served (by staff/admin) and update parent order
CREATE OR REPLACE FUNCTION public.pos_mark_ticket_served(
  p_ticket_id uuid,
  p_staff_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_t public.preparation_tickets%ROWTYPE;
  v_order_status text;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  SELECT * INTO STRICT v_t FROM public.preparation_tickets WHERE id = p_ticket_id FOR UPDATE;
  UPDATE public.order_items
  SET status = 'served'
  WHERE id IN (SELECT order_item_id FROM public.preparation_ticket_items WHERE ticket_id = v_t.id)
    AND NOT is_void AND status <> 'served';
  UPDATE public.order_ready_notifications SET read_at = coalesce(read_at, now()) WHERE ticket_id = v_t.id;
  v_order_status := public.pos_sync_parent_order_status(v_t.order_id);
  SELECT * INTO v_t FROM public.preparation_tickets WHERE id = p_ticket_id;
  RETURN jsonb_build_object('ticket', to_jsonb(v_t), 'order_status', v_order_status);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_mark_ticket_served(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_mark_ticket_served(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_acknowledge_ready_notification(
  p_notification_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  UPDATE public.order_ready_notifications SET read_at = coalesce(read_at, now()) WHERE id = p_notification_id;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_acknowledge_ready_notification(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_acknowledge_ready_notification(uuid) TO authenticated, service_role;

-- Re-fire a ticket (creates a new linked ticket for Kitchen/Bar without duplicating billable items)
CREATE OR REPLACE FUNCTION public.pos_refire_ticket(
  p_ticket_id uuid,
  p_reason text DEFAULT 'Re-fire requested'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_old public.preparation_tickets%ROWTYPE;
  v_new public.preparation_tickets%ROWTYPE;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  SELECT * INTO STRICT v_old FROM public.preparation_tickets WHERE id = p_ticket_id;
  INSERT INTO public.preparation_tickets(
    order_id, station, staff_id, table_number_snapshot, status,
    is_refire, refire_of_ticket_id, refire_reason
  ) VALUES (
    v_old.order_id, v_old.station, v_old.staff_id, v_old.table_number_snapshot, 'pending',
    true, v_old.id, nullif(trim(coalesce(p_reason,'')),'')
  ) RETURNING * INTO v_new;

  INSERT INTO public.preparation_ticket_items(ticket_id, order_id, order_item_id, item_name, variant_name, quantity, instructions, status)
  SELECT v_new.id, order_id, order_item_id, item_name, variant_name, quantity,
         trim(coalesce(instructions,'') || ' [REFIRE: ' || coalesce(p_reason,'') || ']'), 'pending'
  FROM public.preparation_ticket_items
  WHERE ticket_id = v_old.id AND status <> 'cancelled';

  INSERT INTO public.preparation_events(ticket_id, actor_admin_id, action, details)
  VALUES (v_new.id, auth.uid(), 'refired', jsonb_build_object('refire_of', v_old.id, 'reason', p_reason));
  RETURN to_jsonb(v_new);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_refire_ticket(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_refire_ticket(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 6. GUEST QR ORDERING (STRICTLY ISOLATED TO ACTIVE VISIT)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.pos_get_guest_table_menu(p_qr_token uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_table public.tables%ROWTYPE;
  v_visit public.table_visits%ROWTYPE;
  v_settings public.restaurant_settings%ROWTYPE;
  v_items jsonb;
  v_categories jsonb;
BEGIN
  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = true;
  SELECT * INTO v_table FROM public.tables WHERE qr_token = p_qr_token AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid table QR code'; END IF;

  SELECT * INTO v_visit FROM public.table_visits WHERE table_id = v_table.id AND closed_at IS NULL;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'display_order', c.display_order
  ) ORDER BY c.display_order, c.name), '[]'::jsonb) INTO v_categories
  FROM public.menu_categories c WHERE c.is_active;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'name', m.name,
    'category', m.category,
    'description', m.description,
    'price', m.price,
    'image_url', m.image_url,
    'is_available', m.is_available,
    'is_alcohol', m.is_alcohol,
    'dietary_type', m.dietary_type,
    'allergens', m.allergens,
    'prep_time_minutes', m.prep_time_minutes,
    'variants', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'variant_name', v.variant_name, 'price', v.price,
        'volume_ml', v.volume_ml, 'is_available', v.is_available
      ) ORDER BY v.price)
      FROM public.menu_item_variants v WHERE v.menu_item_id = m.id
    ), '[]'::jsonb),
    'addons', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'price', a.price, 'is_available', a.is_available
      ) ORDER BY a.name)
      FROM public.menu_addons a WHERE a.menu_item_id = m.id AND a.is_available
    ), '[]'::jsonb)
  ) ORDER BY m.category, m.sort_order, m.name), '[]'::jsonb) INTO v_items
  FROM public.menu_items m WHERE m.archived_at IS NULL;

  RETURN jsonb_build_object(
    'restaurant', jsonb_build_object(
      'name', v_settings.name, 'logo_url', v_settings.logo_url,
      'currency', v_settings.currency, 'guest_qr_enabled', v_settings.guest_qr_enabled
    ),
    'table', jsonb_build_object(
      'id', v_table.id, 'number', v_table.number, 'label', coalesce(v_table.label, 'Table ' || v_table.number)
    ),
    'active_visit', CASE WHEN v_visit.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_visit.id, 'opened_at', v_visit.opened_at
    ) END,
    'categories', v_categories,
    'menu_items', v_items
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_get_guest_table_menu(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_get_guest_table_menu(uuid) TO service_role;

-- Returns only the current active visit's requests and order statuses (never leaks prior visits or staff!)
CREATE OR REPLACE FUNCTION public.pos_get_guest_visit_orders(p_qr_token uuid, p_visit_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_table public.tables%ROWTYPE;
  v_visit public.table_visits%ROWTYPE;
  v_orders jsonb;
  v_requests jsonb;
BEGIN
  SELECT * INTO v_table FROM public.tables WHERE qr_token = p_qr_token AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid table QR code'; END IF;
  SELECT * INTO v_visit FROM public.table_visits WHERE id = p_visit_id AND table_id = v_table.id AND closed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Visit is not active for this table'; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'status', o.status,
    'subtotal', o.subtotal, 'tax', o.tax, 'total', o.total, 'created_at', o.created_at,
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'name', oi.item_name_snapshot, 'variant_name', oi.variant_name,
        'quantity', oi.quantity, 'unit_price', oi.unit_price, 'status', oi.status
      )) FROM public.order_items oi WHERE oi.order_id = o.id AND NOT oi.is_void
    ), '[]'::jsonb)
  ) ORDER BY o.created_at DESC), '[]'::jsonb) INTO v_orders
  FROM public.orders o WHERE o.visit_id = v_visit.id AND o.status <> 'cancelled';

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'request_type', r.request_type, 'status', r.status,
    'payload', r.payload, 'created_at', r.created_at
  ) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_requests
  FROM public.table_requests r WHERE r.visit_id = v_visit.id;

  RETURN jsonb_build_object('visit_id', v_visit.id, 'orders', v_orders, 'requests', v_requests);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_get_guest_visit_orders(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_get_guest_visit_orders(uuid, uuid) TO service_role;

-- Submit guest QR request — requires active visit, checks alcohol age confirmation, NEVER hits KOT/BOT until staff approves!
CREATE OR REPLACE FUNCTION public.pos_submit_guest_request(
  p_qr_token uuid,
  p_visit_id uuid,
  p_request_type text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_age_confirmed boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_table public.tables%ROWTYPE;
  v_visit public.table_visits%ROWTYPE;
  v_elem jsonb;
  v_mi public.menu_items%ROWTYPE;
  v_has_alcohol boolean := false;
  v_req public.table_requests%ROWTYPE;
  v_clean_items jsonb := '[]'::jsonb;
BEGIN
  IF p_request_type NOT IN ('call_waiter','request_bill','order') THEN
    RAISE EXCEPTION 'Invalid request type';
  END IF;
  SELECT * INTO v_table FROM public.tables WHERE qr_token = p_qr_token AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid table QR code'; END IF;
  SELECT * INTO v_visit FROM public.table_visits WHERE id = p_visit_id AND table_id = v_table.id AND closed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table does not have an active visit matching your session'; END IF;

  IF p_request_type = 'order' THEN
    IF jsonb_typeof(p_payload->'items') <> 'array' OR jsonb_array_length(p_payload->'items') = 0 THEN
      RAISE EXCEPTION 'Order request must contain at least one item';
    END IF;
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
      SELECT * INTO STRICT v_mi FROM public.menu_items WHERE id = (v_elem->>'menu_item_id')::uuid AND is_available AND archived_at IS NULL;
      IF v_mi.is_alcohol THEN v_has_alcohol := true; END IF;
      IF coalesce((v_elem->>'quantity')::int, 0) <= 0 OR coalesce((v_elem->>'quantity')::int, 0) > 50 THEN
        RAISE EXCEPTION 'Invalid quantity for %', v_mi.name;
      END IF;
      v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
        'menu_item_id', v_mi.id,
        'name', v_mi.name,
        'variant_id', nullif(v_elem->>'variant_id', ''),
        'quantity', (v_elem->>'quantity')::int,
        'special_instructions', left(coalesce(v_elem->>'special_instructions',''), 200)
      ));
    END LOOP;
    IF v_has_alcohol AND NOT coalesce(p_age_confirmed, false) THEN
      RAISE EXCEPTION 'Legal drinking age confirmation is required for alcohol orders';
    END IF;
  END IF;

  INSERT INTO public.table_requests(table_id, visit_id, request_type, payload, status)
  VALUES (
    v_table.id, v_visit.id, p_request_type,
    CASE WHEN p_request_type = 'order'
      THEN jsonb_build_object('items', v_clean_items, 'age_confirmed', v_has_alcohol AND p_age_confirmed, 'note', left(coalesce(p_payload->>'note',''), 200))
      ELSE jsonb_build_object('note', left(coalesce(p_payload->>'note',''), 200))
    END,
    'pending'
  ) RETURNING * INTO v_req;

  RETURN to_jsonb(v_req);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_submit_guest_request(uuid, uuid, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_submit_guest_request(uuid, uuid, text, jsonb, boolean) TO service_role;

-- Staff/Admin accepts or rejects a guest table request
CREATE OR REPLACE FUNCTION public.pos_handle_table_request(
  p_request_id uuid,
  p_action text, -- 'accept' | 'reject' | 'complete'
  p_staff_id uuid DEFAULT NULL,
  p_session_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_req public.table_requests%ROWTYPE;
  v_order_res jsonb;
  v_order_id uuid;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  IF p_action NOT IN ('accept','reject','complete') THEN RAISE EXCEPTION 'Invalid action'; END IF;
  SELECT * INTO STRICT v_req FROM public.table_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.status NOT IN ('pending','accepted') THEN RAISE EXCEPTION 'Request already finalized'; END IF;

  IF p_action = 'accept' AND v_req.request_type = 'order' AND v_req.order_id IS NULL THEN
    v_order_res := public.pos_submit_order(
      p_table_id := v_req.table_id,
      p_items := v_req.payload->'items',
      p_order_type := 'dine_in',
      p_source := 'table_qr',
      p_session_id := p_session_id,
      p_staff_id := p_staff_id,
      p_idempotency_key := md5('qr_req:' || v_req.id::text)::uuid,
      p_notes := 'Guest QR Order: ' || coalesce(v_req.payload->>'note','')
    );
    v_order_id := (v_order_res->'order'->>'id')::uuid;
  END IF;

  UPDATE public.table_requests
  SET status = CASE p_action WHEN 'accept' THEN 'accepted' WHEN 'reject' THEN 'rejected' ELSE 'completed' END,
      order_id = coalesce(v_order_id, order_id),
      handled_by = coalesce(p_staff_id, handled_by),
      handled_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_req;

  RETURN jsonb_build_object('request', to_jsonb(v_req), 'order', v_order_res);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_handle_table_request(uuid, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_handle_table_request(uuid, text, uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_submit_guest_feedback(
  p_qr_token uuid,
  p_visit_id uuid,
  p_rating int,
  p_comments text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_table public.tables%ROWTYPE;
  v_visit public.table_visits%ROWTYPE;
  v_inv_id uuid;
  v_fb public.customer_feedback%ROWTYPE;
BEGIN
  IF p_rating < 1 OR p_rating > 5 THEN RAISE EXCEPTION 'Rating must be between 1 and 5'; END IF;
  SELECT * INTO v_table FROM public.tables WHERE qr_token = p_qr_token AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid table QR code'; END IF;
  SELECT * INTO v_visit FROM public.table_visits WHERE id = p_visit_id AND table_id = v_table.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Visit not found for this table'; END IF;
  SELECT id INTO v_inv_id FROM public.invoices WHERE visit_id = v_visit.id ORDER BY created_at DESC LIMIT 1;
  INSERT INTO public.customer_feedback(customer_id, invoice_id, rating, comments)
  VALUES (v_visit.customer_id, v_inv_id, p_rating, left(nullif(trim(coalesce(p_comments,'')),''), 1000))
  RETURNING * INTO v_fb;
  RETURN to_jsonb(v_fb);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_submit_guest_feedback(uuid, uuid, int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_submit_guest_feedback(uuid, uuid, int, text) TO service_role;

-- ============================================================================
-- 7. BILLING, SPLIT INVOICES, PAYMENTS, REFUNDS & VOIDS
-- ============================================================================

-- Create an invoice for specific order_item allocations (supports consolidated tables AND split by item/qty!)
-- p_allocations: [{"order_item_id":"uuid","quantity":1}] — if NULL, allocates ALL remaining unbilled qty for p_order_ids!
CREATE OR REPLACE FUNCTION public.pos_create_invoice(
  p_order_ids uuid[],
  p_allocations jsonb DEFAULT NULL,
  p_discount_type text DEFAULT 'none',
  p_discount_value numeric DEFAULT 0,
  p_customer_id uuid DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_apply_round_off boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_existing public.invoices%ROWTYPE;
  v_settings public.restaurant_settings%ROWTYPE;
  v_cust public.customers%ROWTYPE;
  v_inv public.invoices%ROWTYPE;
  v_visit_id uuid;
  v_alloc_list jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_oi public.order_items%ROWTYPE;
  v_already_billed numeric;
  v_alloc_qty numeric;
  v_addon_unit numeric;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_factor numeric := 1;
  v_total_tax numeric := 0;
  v_round_off numeric := 0;
  v_grand numeric := 0;
  v_item_tax jsonb;
  v_line_sub numeric;
  v_line_disc numeric;
  v_line_tax numeric;
  v_line_rate numeric;
  v_line_incl boolean;
  v_line_tbase numeric;
  v_r jsonb;
  v_lines_snap jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.pos_assert_admin_or_service();

  SELECT * INTO v_existing FROM public.invoices WHERE idempotency_key = v_key;
  IF FOUND THEN
    SELECT coalesce(jsonb_agg(to_jsonb(il)), '[]'::jsonb) INTO v_lines_snap
    FROM public.invoice_lines il WHERE il.invoice_id = v_existing.id;
    RETURN jsonb_build_object('invoice', to_jsonb(v_existing), 'lines', v_lines_snap, 'idempotent_replay', true);
  END IF;

  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = true;

  IF p_allocations IS NOT NULL AND jsonb_typeof(p_allocations) = 'array' AND jsonb_array_length(p_allocations) > 0 THEN
    v_alloc_list := p_allocations;
  ELSE
    IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
      RAISE EXCEPTION 'Provide either order_ids or item allocations';
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'order_item_id', oi.id,
      'quantity', oi.quantity - coalesce(prev.billed_qty, 0)
    )), '[]'::jsonb) INTO v_alloc_list
    FROM public.order_items oi
    LEFT JOIN (
      SELECT il.order_item_id, sum(il.quantity) AS billed_qty
      FROM public.invoice_lines il
      JOIN public.invoices i ON i.id = il.invoice_id
      WHERE i.status <> 'void'
      GROUP BY il.order_item_id
    ) prev ON prev.order_item_id = oi.id
    WHERE oi.order_id = ANY(p_order_ids) AND NOT oi.is_void
      AND (oi.quantity - coalesce(prev.billed_qty, 0)) > 0;
  END IF;

  IF jsonb_array_length(v_alloc_list) = 0 THEN
    RAISE EXCEPTION 'No unbilled items remaining to invoice';
  END IF;

  -- Lock & validate all requested order_items against over-allocation!
  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_alloc_list) LOOP
    v_alloc_qty := coalesce((v_elem->>'quantity')::numeric, 0);
    IF v_alloc_qty <= 0 THEN RAISE EXCEPTION 'Allocated quantity must be positive'; END IF;

    SELECT * INTO STRICT v_oi FROM public.order_items WHERE id = (v_elem->>'order_item_id')::uuid FOR UPDATE;
    IF v_oi.is_void THEN RAISE EXCEPTION 'Cannot invoice voided item %', v_oi.item_name_snapshot; END IF;

    SELECT coalesce(sum(il.quantity), 0) INTO v_already_billed
    FROM public.invoice_lines il
    JOIN public.invoices i ON i.id = il.invoice_id
    WHERE il.order_item_id = v_oi.id AND i.status <> 'void';

    IF v_already_billed + v_alloc_qty > v_oi.quantity + 0.0001 THEN
      RAISE EXCEPTION 'Over-allocation for "%" (ordered %, already billed %, requested %)',
        v_oi.item_name_snapshot, v_oi.quantity, v_already_billed, v_alloc_qty;
    END IF;

    IF v_visit_id IS NULL THEN
      SELECT visit_id INTO v_visit_id FROM public.orders WHERE id = v_oi.order_id;
    END IF;

    SELECT coalesce(sum(a.unit_price * a.quantity), 0) INTO v_addon_unit
    FROM public.order_item_addons a WHERE a.order_item_id = v_oi.id;

    v_subtotal := v_subtotal + round((coalesce(v_oi.unit_price, 0) + v_addon_unit) * v_alloc_qty, 2);
  END LOOP;

  -- Validate discount
  IF p_discount_type = 'flat' THEN
    v_discount := least(v_subtotal, greatest(0, coalesce(p_discount_value, 0)));
  ELSIF p_discount_type = 'percentage' THEN
    IF coalesce(p_discount_value, 0) > 100 THEN RAISE EXCEPTION 'Percentage discount cannot exceed 100 percent'; END IF;
    v_discount := round(v_subtotal * greatest(0, coalesce(p_discount_value, 0)) / 100.0, 2);
  ELSE
    v_discount := 0;
  END IF;

  v_factor := CASE WHEN v_subtotal > 0 THEN greatest(0, (v_subtotal - v_discount) / v_subtotal) ELSE 0 END;

  IF p_customer_id IS NOT NULL THEN
    SELECT * INTO v_cust FROM public.customers WHERE id = p_customer_id;
  END IF;

  INSERT INTO public.invoices(
    visit_id, customer_id, staff_id, issued_by,
    customer_snapshot, merchant_snapshot,
    status, subtotal, discount, discount_type, discount_value,
    tax, round_off, total, currency,
    invoice_prefix_snapshot, issued_at, idempotency_key, notes
  ) VALUES (
    v_visit_id, p_customer_id, p_staff_id, auth.uid(),
    CASE WHEN v_cust.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('name', v_cust.full_name, 'phone', v_cust.phone, 'email', v_cust.email) END,
    jsonb_build_object(
      'name', v_settings.name, 'address', v_settings.address, 'phone', v_settings.phone,
      'email', v_settings.email, 'gstin', v_settings.gstin, 'fssai', v_settings.fssai_number,
      'licence_number', v_settings.licence_number, 'upi_vpa', v_settings.upi_vpa, 'footer', v_settings.receipt_footer
    ),
    'issued', round(v_subtotal, 2), round(v_discount, 2),
    coalesce(nullif(p_discount_type,''), 'none'), greatest(0, coalesce(p_discount_value, 0)),
    0, 0, 0, v_settings.currency,
    v_settings.invoice_prefix, now(), v_key, nullif(trim(coalesce(p_notes,'')),'')
  ) RETURNING * INTO v_inv;

  UPDATE public.invoices
  SET display_number = coalesce(invoice_prefix_snapshot, 'LD') || '-' || lpad(invoice_number::text, 5, '0')
  WHERE id = v_inv.id
  RETURNING * INTO v_inv;

  -- Insert invoice_lines with frozen snapshots & prorated discount/tax
  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_alloc_list) LOOP
    v_alloc_qty := (v_elem->>'quantity')::numeric;
    SELECT * INTO STRICT v_oi FROM public.order_items WHERE id = (v_elem->>'order_item_id')::uuid;
    SELECT coalesce(sum(a.unit_price * a.quantity), 0) INTO v_addon_unit
    FROM public.order_item_addons a WHERE a.order_item_id = v_oi.id;

    v_line_sub := round((coalesce(v_oi.unit_price, 0) + v_addon_unit) * v_alloc_qty, 2);
    v_line_disc := round(v_line_sub - (v_line_sub * v_factor), 2);
    v_line_tax := 0;
    v_item_tax := coalesce(v_oi.tax_snapshot, '{}'::jsonb);

    IF v_item_tax ? 'profile_id' AND v_item_tax->>'profile_id' IS NOT NULL THEN
      v_line_rate := coalesce((v_item_tax->>'total_rate')::numeric, 0);
      v_line_incl := coalesce((v_item_tax->>'inclusive')::boolean, false);
      v_line_tbase := CASE WHEN v_line_incl AND v_line_rate > 0
        THEN round((v_line_sub - v_line_disc) / (1 + v_line_rate / 100.0), 2)
        ELSE (v_line_sub - v_line_disc) END;
      DECLARE v_new_rates jsonb := '[]'::jsonb;
      BEGIN
        FOR v_r IN SELECT * FROM jsonb_array_elements(coalesce(v_item_tax->'rates', '[]'::jsonb)) LOOP
          DECLARE v_ramt numeric := round(v_line_tbase * coalesce((v_r->>'rate')::numeric, 0) / 100.0, 2);
          BEGIN
            IF NOT v_line_incl THEN v_line_tax := v_line_tax + v_ramt; END IF;
            v_new_rates := v_new_rates || jsonb_build_array(jsonb_build_object(
              'name', v_r->>'name', 'rate', (v_r->>'rate')::numeric, 'amount', v_ramt
            ));
          END;
        END LOOP;
        v_item_tax := jsonb_build_object(
          'profile_name', v_item_tax->>'profile_name', 'inclusive', v_line_incl,
          'total_rate', v_line_rate, 'taxable_base', v_line_tbase,
          'tax_amount', v_line_tax, 'rates', v_new_rates
        );
      END;
    END IF;

    v_total_tax := v_total_tax + v_line_tax;

    INSERT INTO public.invoice_lines(
      invoice_id, order_item_id, item_name, variant_name,
      quantity, unit_price, discount_amount, tax_breakdown, line_total
    ) VALUES (
      v_inv.id, v_oi.id, coalesce(v_oi.item_name_snapshot, 'Item'), v_oi.variant_name,
      round(v_alloc_qty, 3), round(coalesce(v_oi.unit_price, 0) + v_addon_unit, 2),
      v_line_disc, v_item_tax, round((v_line_sub - v_line_disc) + v_line_tax, 2)
    );
  END LOOP;

  v_grand := round(v_subtotal - v_discount + v_total_tax, 2);
  IF p_apply_round_off THEN
    v_round_off := round(round(v_grand, 0) - v_grand, 2);
    v_grand := round(v_grand + v_round_off, 2);
  END IF;

  UPDATE public.invoices
  SET tax = round(v_total_tax, 2),
      round_off = v_round_off,
      total = v_grand
  WHERE id = v_inv.id
  RETURNING * INTO v_inv;

  SELECT coalesce(jsonb_agg(to_jsonb(il)), '[]'::jsonb) INTO v_lines_snap
  FROM public.invoice_lines il WHERE il.invoice_id = v_inv.id;

  RETURN jsonb_build_object('invoice', to_jsonb(v_inv), 'lines', v_lines_snap, 'idempotent_replay', false);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_create_invoice(uuid[], jsonb, text, numeric, uuid, uuid, uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_create_invoice(uuid[], jsonb, text, numeric, uuid, uuid, uuid, text, boolean) TO authenticated, service_role;

-- Record payment (supports split tenders, partial/credit, tips, idempotent retries!)
CREATE OR REPLACE FUNCTION public.pos_record_payment(
  p_invoice_id uuid,
  p_method text,
  p_amount numeric,
  p_external_reference text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL,
  p_tip_amount numeric DEFAULT 0,
  p_source text DEFAULT 'manual',
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_existing public.payments%ROWTYPE;
  v_inv public.invoices%ROWTYPE;
  v_paid numeric;
  v_refunded numeric;
  v_balance numeric;
  v_pay public.payments%ROWTYPE;
  v_shift_id uuid;
  v_table_id uuid;
  v_freed boolean := false;
  v_ord_id uuid;
BEGIN
  PERFORM public.pos_assert_admin_or_service();
  IF p_method NOT IN ('cash','card','upi','credit','other') THEN RAISE EXCEPTION 'Invalid payment method'; END IF;
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Payment amount must be positive'; END IF;
  IF p_source NOT IN ('manual','gateway') THEN RAISE EXCEPTION 'Invalid payment source'; END IF;

  SELECT * INTO v_existing FROM public.payments WHERE idempotency_key = v_key;
  IF FOUND THEN
    SELECT * INTO v_inv FROM public.invoices WHERE id = v_existing.invoice_id;
    RETURN jsonb_build_object('payment', to_jsonb(v_existing), 'invoice', to_jsonb(v_inv), 'idempotent_replay', true);
  END IF;

  SELECT * INTO STRICT v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF v_inv.status IN ('void','refunded') THEN RAISE EXCEPTION 'Cannot pay a % invoice', v_inv.status; END IF;

  SELECT coalesce(sum(amount), 0) INTO v_paid FROM public.payments WHERE invoice_id = v_inv.id AND status = 'confirmed';
  SELECT coalesce(sum(r.amount), 0) INTO v_refunded
  FROM public.refunds r JOIN public.payments p ON p.id = r.payment_id
  WHERE p.invoice_id = v_inv.id AND r.status = 'confirmed';

  v_balance := round(v_inv.total - v_paid + v_refunded, 2);
  IF p_amount > v_balance + 0.01 THEN
    RAISE EXCEPTION 'Payment ₹% exceeds remaining balance ₹%', p_amount, v_balance;
  END IF;

  INSERT INTO public.payments(
    invoice_id, staff_id, admin_id, method, amount, status,
    external_reference, idempotency_key, tip_amount, source, provider_status, notes
  ) VALUES (
    v_inv.id, p_staff_id, auth.uid(), p_method, round(p_amount, 2), 'confirmed',
    nullif(trim(coalesce(p_external_reference,'')),''), v_key,
    greatest(0, round(coalesce(p_tip_amount, 0), 2)), p_source,
    CASE WHEN p_source = 'manual' THEN 'manual_recorded' ELSE 'confirmed' END,
    nullif(trim(coalesce(p_notes,'')),'')
  ) RETURNING * INTO v_pay;

  -- Record cash drawer movement if an active cash shift is open
  IF p_method = 'cash' THEN
    SELECT id INTO v_shift_id FROM public.cash_shifts WHERE closed_at IS NULL ORDER BY opened_at DESC LIMIT 1;
    IF v_shift_id IS NOT NULL THEN
      INSERT INTO public.cash_movements(shift_id, payment_id, movement_type, amount, reason, admin_id, staff_id)
      VALUES (v_shift_id, v_pay.id, 'sale', round(p_amount, 2), 'Invoice ' || coalesce(v_inv.display_number, v_inv.invoice_number::text), auth.uid(), p_staff_id);
      IF coalesce(p_tip_amount, 0) > 0 THEN
        INSERT INTO public.cash_movements(shift_id, payment_id, movement_type, amount, reason, admin_id, staff_id)
        VALUES (v_shift_id, v_pay.id, 'tip', round(p_tip_amount, 2), 'Tip on ' || coalesce(v_inv.display_number, v_inv.invoice_number::text), auth.uid(), p_staff_id);
      END IF;
    END IF;
  END IF;

  -- Recompute invoice settlement state
  v_paid := round(v_paid + p_amount, 2);
  IF v_paid >= v_inv.total - 0.01 THEN
    UPDATE public.invoices
    SET status = 'paid', paid_at = coalesce(paid_at, now()),
        tip_amount = tip_amount + greatest(0, round(coalesce(p_tip_amount, 0), 2))
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;

    -- Mark linked orders as paid ONLY if every non-void order_item is fully invoiced across PAID invoices
    FOR v_ord_id IN
      SELECT DISTINCT oi.order_id
      FROM public.invoice_lines il
      JOIN public.order_items oi ON oi.id = il.order_item_id
      WHERE il.invoice_id = v_inv.id
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.order_items oi
        LEFT JOIN (
          SELECT il2.order_item_id, sum(il2.quantity) AS paid_qty
          FROM public.invoice_lines il2
          JOIN public.invoices i2 ON i2.id = il2.invoice_id
          WHERE i2.status = 'paid'
          GROUP BY il2.order_item_id
        ) pb ON pb.order_item_id = oi.id
        WHERE oi.order_id = v_ord_id AND NOT oi.is_void
          AND coalesce(pb.paid_qty, 0) < oi.quantity - 0.0001
      ) THEN
        UPDATE public.orders
        SET status = 'paid', settled_at = coalesce(settled_at, now()),
            settled_by = coalesce(settled_by, auth.uid()),
            settled_staff_id = coalesce(settled_staff_id, p_staff_id),
            payment_method = CASE
              WHEN (SELECT count(DISTINCT method) FROM public.payments WHERE invoice_id = v_inv.id AND status = 'confirmed') > 1 THEN 'split'
              ELSE p_method END
        WHERE id = v_ord_id AND status NOT IN ('paid','cancelled');
      END IF;
    END LOOP;

    -- Award loyalty points if linked to a customer (1 point per ₹100)
    IF v_inv.customer_id IS NOT NULL AND floor(v_inv.total / 100.0) >= 1 THEN
      IF NOT EXISTS (SELECT 1 FROM public.loyalty_ledger WHERE invoice_id = v_inv.id AND points_delta > 0) THEN
        INSERT INTO public.loyalty_ledger(customer_id, invoice_id, points_delta, reason)
        VALUES (v_inv.customer_id, v_inv.id, floor(v_inv.total / 100.0)::int, 'Invoice ' || coalesce(v_inv.display_number, v_inv.invoice_number::text));
      END IF;
    END IF;

    -- Release table ONLY if zero open orders & zero unpaid invoices remain
    IF v_inv.visit_id IS NOT NULL THEN
      SELECT table_id INTO v_table_id FROM public.table_visits WHERE id = v_inv.visit_id;
      IF v_table_id IS NOT NULL THEN
        v_freed := public.pos_close_table_visit_if_clear(v_table_id);
      END IF;
    END IF;
  ELSE
    UPDATE public.invoices
    SET status = 'part_paid',
        tip_amount = tip_amount + greatest(0, round(coalesce(p_tip_amount, 0), 2))
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;
  END IF;

  RETURN jsonb_build_object(
    'payment', to_jsonb(v_pay),
    'invoice', to_jsonb(v_inv),
    'table_released', v_freed,
    'remaining_balance', greatest(0, round(v_inv.total - v_paid + v_refunded, 2)),
    'idempotent_replay', false
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_record_payment(uuid, text, numeric, text, uuid, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_record_payment(uuid, text, numeric, text, uuid, uuid, numeric, text, text) TO authenticated, service_role;

-- Admin-only Refund with over-refund prevention & idempotency
CREATE OR REPLACE FUNCTION public.pos_issue_refund(
  p_payment_id uuid,
  p_amount numeric,
  p_reason text,
  p_reference text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_existing public.refunds%ROWTYPE;
  v_pay public.payments%ROWTYPE;
  v_refunded numeric;
  v_ref public.refunds%ROWTYPE;
  v_shift_id uuid;
  v_inv public.invoices%ROWTYPE;
  v_total_paid numeric;
  v_total_refunded numeric;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required to issue refunds'; END IF;
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Refund amount must be positive'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Refund reason is required'; END IF;

  SELECT * INTO v_existing FROM public.refunds WHERE idempotency_key = v_key;
  IF FOUND THEN RETURN jsonb_build_object('refund', to_jsonb(v_existing), 'idempotent_replay', true); END IF;

  SELECT * INTO STRICT v_pay FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF v_pay.status <> 'confirmed' THEN RAISE EXCEPTION 'Cannot refund a non-confirmed payment'; END IF;

  SELECT coalesce(sum(amount), 0) INTO v_refunded FROM public.refunds WHERE payment_id = v_pay.id AND status = 'confirmed';
  IF v_refunded + p_amount > v_pay.amount + 0.001 THEN
    RAISE EXCEPTION 'Over-refund blocked: payment ₹%, already refunded ₹%, requested ₹%', v_pay.amount, v_refunded, p_amount;
  END IF;

  INSERT INTO public.refunds(payment_id, amount, reason, approved_by, status, reference, idempotency_key)
  VALUES (v_pay.id, round(p_amount, 2), trim(p_reason), auth.uid(), 'confirmed', nullif(trim(coalesce(p_reference,'')),''), v_key)
  RETURNING * INTO v_ref;

  IF v_pay.method = 'cash' THEN
    SELECT id INTO v_shift_id FROM public.cash_shifts WHERE closed_at IS NULL ORDER BY opened_at DESC LIMIT 1;
    IF v_shift_id IS NOT NULL THEN
      INSERT INTO public.cash_movements(shift_id, payment_id, refund_id, movement_type, amount, reason, admin_id)
      VALUES (v_shift_id, v_pay.id, v_ref.id, 'refund', round(p_amount, 2), 'Refund: ' || trim(p_reason), auth.uid());
    END IF;
  END IF;

  SELECT * INTO v_inv FROM public.invoices WHERE id = v_pay.invoice_id FOR UPDATE;
  SELECT coalesce(sum(amount), 0) INTO v_total_paid FROM public.payments WHERE invoice_id = v_inv.id AND status = 'confirmed';
  SELECT coalesce(sum(r.amount), 0) INTO v_total_refunded
  FROM public.refunds r JOIN public.payments p ON p.id = r.payment_id WHERE p.invoice_id = v_inv.id AND r.status = 'confirmed';

  IF v_total_refunded >= v_total_paid - 0.01 THEN
    UPDATE public.invoices SET status = 'refunded' WHERE id = v_inv.id;
  END IF;

  RETURN jsonb_build_object('refund', to_jsonb(v_ref), 'idempotent_replay', false);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_issue_refund(uuid, numeric, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_issue_refund(uuid, numeric, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_void_invoice(p_invoice_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
  v_net_paid numeric;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required to void invoices'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Void reason is required'; END IF;
  SELECT * INTO STRICT v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  SELECT coalesce(sum(p.amount), 0) - coalesce((SELECT sum(r.amount) FROM public.refunds r JOIN public.payments px ON px.id = r.payment_id WHERE px.invoice_id = p_invoice_id AND r.status = 'confirmed'), 0)
  INTO v_net_paid FROM public.payments p WHERE p.invoice_id = p_invoice_id AND p.status = 'confirmed';
  IF v_net_paid > 0.01 THEN
    RAISE EXCEPTION 'Cannot void invoice with ₹% confirmed payments. Issue refund first.', v_net_paid;
  END IF;
  UPDATE public.invoices SET status = 'void', void_reason = trim(p_reason), voided_by = auth.uid(), voided_at = now()
  WHERE id = p_invoice_id RETURNING * INTO v_inv;
  RETURN to_jsonb(v_inv);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_void_invoice(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_void_invoice(uuid, text) TO authenticated;

-- ============================================================================
-- 8. CASH SHIFTS, EXPENSES & IMMUTABLE DAILY CLOSURE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.pos_open_cash_shift(p_opening_cash numeric, p_device_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_shift public.cash_shifts%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shifts WHERE closed_at IS NULL) THEN
    RAISE EXCEPTION 'A cash shift is already open. Close it before opening a new one.';
  END IF;
  INSERT INTO public.cash_shifts(device_id, opened_by, opening_cash)
  VALUES (p_device_id, auth.uid(), greatest(0, round(coalesce(p_opening_cash, 0), 2)))
  RETURNING * INTO v_shift;
  RETURN to_jsonb(v_shift);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_open_cash_shift(numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_open_cash_shift(numeric, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_record_cash_movement(
  p_shift_id uuid, p_movement_type text, p_amount numeric, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_shift public.cash_shifts%ROWTYPE; v_mov public.cash_movements%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF p_movement_type NOT IN ('deposit','withdrawal','expense') THEN RAISE EXCEPTION 'Use deposit, withdrawal, or expense'; END IF;
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  SELECT * INTO STRICT v_shift FROM public.cash_shifts WHERE id = p_shift_id FOR UPDATE;
  IF v_shift.closed_at IS NOT NULL THEN RAISE EXCEPTION 'Cash shift is already closed'; END IF;
  INSERT INTO public.cash_movements(shift_id, movement_type, amount, reason, admin_id)
  VALUES (p_shift_id, p_movement_type, round(p_amount, 2), trim(p_reason), auth.uid())
  RETURNING * INTO v_mov;
  RETURN to_jsonb(v_mov);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_record_cash_movement(uuid, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_record_cash_movement(uuid, text, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_close_cash_shift(p_shift_id uuid, p_declared_closing_cash numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_shift public.cash_shifts%ROWTYPE;
  v_expected numeric;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  SELECT * INTO STRICT v_shift FROM public.cash_shifts WHERE id = p_shift_id FOR UPDATE;
  IF v_shift.closed_at IS NOT NULL THEN RAISE EXCEPTION 'Cash shift is already closed'; END IF;
  SELECT v_shift.opening_cash
    + coalesce(sum(CASE WHEN movement_type IN ('sale','deposit') THEN amount ELSE 0 END), 0)
    - coalesce(sum(CASE WHEN movement_type IN ('refund','withdrawal','expense') THEN amount ELSE 0 END), 0)
  INTO v_expected
  FROM public.cash_movements WHERE shift_id = p_shift_id;

  UPDATE public.cash_shifts
  SET closed_by = auth.uid(),
      declared_closing_cash = round(greatest(0, p_declared_closing_cash), 2),
      expected_closing_cash = round(v_expected, 2),
      closed_at = now()
  WHERE id = p_shift_id
  RETURNING * INTO v_shift;
  RETURN to_jsonb(v_shift);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_close_cash_shift(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_close_cash_shift(uuid, numeric) TO authenticated;

-- ============================================================================
-- 9. ADMIN ANALYTICS, SAFE MENU IMPORT & ALLOWLISTED RECORDS EXPLORER
-- ============================================================================

CREATE OR REPLACE FUNCTION public.pos_admin_analytics(
  p_from_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  p_to_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date)
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_from timestamptz := (p_from_date::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_to timestamptz := ((p_to_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_summary jsonb;
  v_tenders jsonb;
  v_station_split jsonb;
  v_best_sellers jsonb;
  v_staff_perf jsonb;
  v_hourly jsonb;
  v_expenses numeric;
  v_low_stock jsonb;
  v_active_tables int;
  v_open_orders int;
  v_avg_prep_min numeric;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;

  SELECT jsonb_build_object(
    'invoice_count', count(*),
    'gross_billed', coalesce(sum(total), 0),
    'subtotal', coalesce(sum(subtotal), 0),
    'discounts', coalesce(sum(discount), 0),
    'tax', coalesce(sum(tax), 0),
    'tips', coalesce(sum(tip_amount), 0),
    'avg_bill', CASE WHEN count(*) > 0 THEN round(sum(total) / count(*), 2) ELSE 0 END,
    'net_collections', coalesce((
      SELECT sum(p.amount) FROM public.payments p
      JOIN public.invoices i2 ON i2.id = p.invoice_id
      WHERE p.status = 'confirmed' AND p.received_at >= v_from AND p.received_at < v_to
    ), 0),
    'refunds', coalesce((
      SELECT sum(r.amount) FROM public.refunds r
      WHERE r.status = 'confirmed' AND r.created_at >= v_from AND r.created_at < v_to
    ), 0),
    'outstanding', coalesce((
      SELECT sum(s.outstanding) FROM public.invoice_payment_summary s
      JOIN public.invoices i3 ON i3.id = s.id
      WHERE i3.status IN ('issued','part_paid') AND s.outstanding > 0
    ), 0)
  ) INTO v_summary
  FROM public.invoices
  WHERE status IN ('issued','part_paid','paid','refunded')
    AND issued_at >= v_from AND issued_at < v_to;

  SELECT coalesce(jsonb_agg(jsonb_build_object('method', method, 'amount', amt, 'count', cnt)), '[]'::jsonb) INTO v_tenders
  FROM (
    SELECT method, round(sum(amount), 2) AS amt, count(*) AS cnt
    FROM public.payments
    WHERE status = 'confirmed' AND received_at >= v_from AND received_at < v_to
    GROUP BY method ORDER BY amt DESC
  ) t;

  SELECT coalesce(jsonb_agg(jsonb_build_object('station', station, 'revenue', rev, 'qty', qty)), '[]'::jsonb) INTO v_station_split
  FROM (
    SELECT coalesce(oi.station, 'kitchen') AS station,
           round(sum(oi.unit_price * oi.quantity), 2) AS rev,
           sum(oi.quantity) AS qty
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE NOT oi.is_void AND o.status <> 'cancelled' AND o.created_at >= v_from AND o.created_at < v_to
    GROUP BY 1
  ) s;

  SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'revenue', rev)), '[]'::jsonb) INTO v_best_sellers
  FROM (
    SELECT coalesce(oi.item_name_snapshot, 'Unknown') AS name,
           sum(oi.quantity) AS qty,
           round(sum(oi.unit_price * oi.quantity), 2) AS rev
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE NOT oi.is_void AND o.status <> 'cancelled' AND o.created_at >= v_from AND o.created_at < v_to
    GROUP BY 1 ORDER BY rev DESC LIMIT 10
  ) b;

  SELECT coalesce(jsonb_agg(jsonb_build_object('staff_code', staff_code, 'full_name', full_name, 'orders', ord_cnt, 'revenue', rev)), '[]'::jsonb) INTO v_staff_perf
  FROM (
    SELECT coalesce(o.staff_code_snapshot, 'ADMIN') AS staff_code,
           coalesce(sm.full_name, 'Admin / Direct') AS full_name,
           count(*) AS ord_cnt,
           round(sum(o.total), 2) AS rev
    FROM public.orders o
    LEFT JOIN public.staff_members sm ON sm.id = o.staff_id
    WHERE o.status <> 'cancelled' AND o.created_at >= v_from AND o.created_at < v_to
    GROUP BY 1, 2 ORDER BY rev DESC
  ) sp;

  SELECT coalesce(jsonb_agg(jsonb_build_object('hour', hr, 'revenue', rev, 'orders', cnt) ORDER BY hr), '[]'::jsonb) INTO v_hourly
  FROM (
    SELECT extract(hour FROM (created_at AT TIME ZONE 'Asia/Kolkata'))::int AS hr,
           round(sum(total), 2) AS rev, count(*) AS cnt
    FROM public.orders
    WHERE status <> 'cancelled' AND created_at >= v_from AND created_at < v_to
    GROUP BY 1
  ) h;

  SELECT coalesce(sum(amount), 0) INTO v_expenses FROM public.expenses WHERE expense_date BETWEEN p_from_date AND p_to_date;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'on_hand', on_hand, 'reorder_level', reorder_level, 'base_unit', base_unit)), '[]'::jsonb) INTO v_low_stock
  FROM public.inventory_on_hand WHERE low_stock;

  SELECT count(*) INTO v_active_tables FROM public.table_visits WHERE closed_at IS NULL;
  SELECT count(*) INTO v_open_orders FROM public.orders WHERE status IN ('pending','preparing','ready','served','held');

  SELECT round(avg(extract(epoch FROM (ready_at - created_at)) / 60.0)::numeric, 1) INTO v_avg_prep_min
  FROM public.preparation_tickets
  WHERE ready_at IS NOT NULL AND created_at >= v_from AND created_at < v_to;

  RETURN jsonb_build_object(
    'range', jsonb_build_object('from', p_from_date, 'to', p_to_date),
    'summary', v_summary,
    'tenders', v_tenders,
    'station_split', v_station_split,
    'best_sellers', v_best_sellers,
    'staff_performance', v_staff_perf,
    'hourly', v_hourly,
    'expenses', round(v_expenses, 2),
    'low_stock', v_low_stock,
    'active_tables', v_active_tables,
    'open_orders', v_open_orders,
    'avg_prep_minutes', coalesce(v_avg_prep_min, 0),
    'void_count', (SELECT count(*) FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id WHERE oi.is_void AND o.created_at >= v_from AND o.created_at < v_to)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_analytics(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_analytics(date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_close_business_day(p_business_date date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_snap jsonb;
  v_row public.daily_closures%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF EXISTS (SELECT 1 FROM public.daily_closures WHERE business_date = p_business_date) THEN
    RAISE EXCEPTION 'Business date % is already closed and immutable', p_business_date;
  END IF;
  v_snap := public.pos_admin_analytics(p_business_date, p_business_date);
  INSERT INTO public.daily_closures(business_date, snapshot, closed_by)
  VALUES (p_business_date, v_snap, auth.uid())
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_close_business_day(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_close_business_day(date) TO authenticated;

-- Safe non-destructive idempotent menu import (preview or commit)
CREATE OR REPLACE FUNCTION public.pos_import_menu_items(
  p_items jsonb,
  p_dry_run boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_elem jsonb;
  v_name text;
  v_cat text;
  v_price numeric;
  v_station text;
  v_tax_type text;
  v_cat_id uuid;
  v_is_dup boolean;
  v_new_count int := 0;
  v_dup_count int := 0;
  v_err_count int := 0;
  v_preview jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    v_name := trim(coalesce(v_elem->>'name', ''));
    v_cat := trim(coalesce(v_elem->>'category', 'Uncategorized'));
    v_price := coalesce((v_elem->>'price')::numeric, -1);
    v_station := lower(trim(coalesce(v_elem->>'station', 'kitchen')));
    v_tax_type := coalesce(nullif(trim(v_elem->>'tax_type'), ''), CASE WHEN v_station = 'bar' THEN 'alcohol_vat' ELSE 'food_gst' END);

    IF v_name = '' OR v_price < 0 OR v_station NOT IN ('kitchen','bar') THEN
      v_err_count := v_err_count + 1;
      v_preview := v_preview || jsonb_build_array(jsonb_build_object('name', v_name, 'category', v_cat, 'price', v_price, 'station', v_station, 'status', 'invalid'));
      CONTINUE;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.menu_items WHERE lower(trim(name)) = lower(v_name) AND lower(trim(category)) = lower(v_cat)
    ) INTO v_is_dup;

    IF v_is_dup THEN
      v_dup_count := v_dup_count + 1;
      v_preview := v_preview || jsonb_build_array(jsonb_build_object('name', v_name, 'category', v_cat, 'price', v_price, 'station', v_station, 'status', 'duplicate_skipped'));
    ELSE
      v_new_count := v_new_count + 1;
      IF NOT p_dry_run THEN
        INSERT INTO public.menu_categories(name) VALUES (v_cat) ON CONFLICT (name) DO NOTHING;
        SELECT id INTO v_cat_id FROM public.menu_categories WHERE name = v_cat;
        INSERT INTO public.menu_items(name, category, category_id, price, station, tax_type, is_alcohol, is_available, has_variants, description)
        VALUES (v_name, v_cat, v_cat_id, round(v_price, 2), v_station, v_tax_type, (v_station = 'bar'), true, false, coalesce(v_elem->>'description',''));
      END IF;
      v_preview := v_preview || jsonb_build_array(jsonb_build_object('name', v_name, 'category', v_cat, 'price', v_price, 'station', v_station, 'status', CASE WHEN p_dry_run THEN 'ready_to_insert' ELSE 'inserted' END));
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'dry_run', p_dry_run, 'new_count', v_new_count,
    'duplicate_count', v_dup_count, 'error_count', v_err_count,
    'items', v_preview
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_import_menu_items(jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_import_menu_items(jsonb, boolean) TO authenticated;

-- Strict server-allowlisted Admin Records Explorer (NO arbitrary SQL, NO pos_private, NO delete!)
CREATE OR REPLACE FUNCTION public.pos_admin_query_table(
  p_table_name text,
  p_search text DEFAULT NULL,
  p_page int DEFAULT 1,
  p_page_size int DEFAULT 25
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'profiles','user_roles','restaurant_settings',
    'staff_members','staff_registration_requests','staff_shifts','staff_login_attempts',
    'pos_devices','pos_sessions',
    'table_sections','tables','table_visits','reservations','table_transfers','table_requests',
    'menu_categories','menu_items','menu_item_variants','menu_addons','promotions','tax_profiles','tax_rates',
    'orders','order_items','order_item_addons',
    'preparation_tickets','preparation_ticket_items','preparation_events','order_ready_notifications',
    'invoices','invoice_lines','invoice_adjustments','payments','refunds',
    'cash_shifts','cash_movements','expenses','daily_closures',
    'inventory_items','inventory_lots','recipe_components','stock_movements','stock_counts',
    'liquor_bottles','liquor_pours','suppliers','purchase_orders','purchase_items',
    'customers','customer_feedback','loyalty_ledger',
    'integration_orders','print_jobs','pos_audit_log'
  ];
  v_limit int := least(100, greatest(1, coalesce(p_page_size, 25)));
  v_offset int := (greatest(1, coalesce(p_page, 1)) - 1) * v_limit;
  v_total bigint;
  v_rows jsonb;
  v_search text := nullif(trim(coalesce(p_search, '')), '');
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF NOT (p_table_name = ANY(v_allowed)) THEN
    RAISE EXCEPTION 'Table "%" is not permitted in the Admin explorer', p_table_name;
  END IF;

  IF v_search IS NULL THEN
    EXECUTE format('SELECT count(*) FROM public.%I', p_table_name) INTO v_total;
    EXECUTE format('SELECT coalesce(jsonb_agg(t), ''[]''::jsonb) FROM (SELECT * FROM public.%I ORDER BY 1 DESC LIMIT %s OFFSET %s) t', p_table_name, v_limit, v_offset) INTO v_rows;
  ELSE
    EXECUTE format('SELECT count(*) FROM public.%I t WHERE to_jsonb(t)::text ILIKE %L', p_table_name, '%' || v_search || '%') INTO v_total;
    EXECUTE format('SELECT coalesce(jsonb_agg(sub), ''[]''::jsonb) FROM (SELECT * FROM public.%I t WHERE to_jsonb(t)::text ILIKE %L ORDER BY 1 DESC LIMIT %s OFFSET %s) sub', p_table_name, '%' || v_search || '%', v_limit, v_offset) INTO v_rows;
  END IF;

  RETURN jsonb_build_object(
    'table', p_table_name,
    'total', v_total,
    'page', greatest(1, coalesce(p_page, 1)),
    'page_size', v_limit,
    'rows', v_rows
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_query_table(text, text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_query_table(text, text, int, int) TO authenticated;

-- Add remaining operational tables to Supabase Realtime publication when present
DO $$ DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY[
      'tables','table_visits','table_requests','orders','order_items',
      'invoices','payments','refunds','inventory_items','stock_movements',
      'liquor_bottles','liquor_pours','pos_devices','pos_sessions'
    ] LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMIT;
