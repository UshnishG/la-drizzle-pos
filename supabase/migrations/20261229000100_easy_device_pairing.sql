-- La Drizzle POS — Effortless 6-digit single-use Device Pairing (QR / Link / Code)
-- Raw token lives ONLY in pos_private.pairing_codes for up to 15 minutes and is
-- wiped immediately upon first claim. Long-term storage remains SHA-256 digest only.

BEGIN;

CREATE TABLE IF NOT EXISTS pos_private.pairing_codes (
  code text PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  device_id uuid NOT NULL REFERENCES public.pos_devices(id) ON DELETE CASCADE,
  device_token text NOT NULL,
  device_name text NOT NULL,
  station text NOT NULL CHECK (station IN ('staff','kitchen','bar')),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  used_at timestamptz
);
REVOKE ALL ON pos_private.pairing_codes FROM PUBLIC, anon, authenticated;

-- Admin-only: create paired device + return 6-digit single-use pairing code (valid 15 min)
CREATE OR REPLACE FUNCTION public.pos_pair_device_easy(p_name text, p_station text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_res jsonb;
  v_device_id uuid;
  v_token text;
  v_code text;
  v_expires timestamptz := now() + interval '15 minutes';
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF length(trim(coalesce(p_name, ''))) < 1 THEN RAISE EXCEPTION 'Device name is required'; END IF;
  IF p_station NOT IN ('staff','kitchen','bar') THEN RAISE EXCEPTION 'Invalid station'; END IF;

  -- Prune expired unused codes opportunistically
  DELETE FROM pos_private.pairing_codes WHERE expires_at < now() OR used_at IS NOT NULL;

  v_res := public.pos_pair_device(trim(p_name), p_station);
  v_device_id := (v_res->>'device_id')::uuid;
  v_token := v_res->>'device_token';

  LOOP
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM pos_private.pairing_codes WHERE code = v_code);
  END LOOP;

  INSERT INTO pos_private.pairing_codes(code, device_id, device_token, device_name, station, expires_at)
  VALUES (v_code, v_device_id, v_token, trim(p_name), p_station, v_expires);

  RETURN jsonb_build_object(
    'device_id', v_device_id,
    'device_token', v_token,
    'pairing_code', v_code,
    'expires_at', v_expires,
    'name', trim(p_name),
    'station', p_station
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_pair_device_easy(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_pair_device_easy(text, text) TO authenticated;

-- Service-role only: atomically claim a 6-digit pairing code once & wipe plaintext token
CREATE OR REPLACE FUNCTION public.pos_claim_pairing_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_clean text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g');
  v_row pos_private.pairing_codes%ROWTYPE;
BEGIN
  IF length(v_clean) <> 6 THEN
    RAISE EXCEPTION 'Enter the 6-digit pairing code';
  END IF;

  SELECT * INTO v_row
  FROM pos_private.pairing_codes
  WHERE code = v_clean AND used_at IS NULL AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired pairing code. Generate a fresh code in Admin -> Staff & Devices.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.pos_devices WHERE id = v_row.device_id AND is_active) THEN
    RAISE EXCEPTION 'This device has been suspended.';
  END IF;

  -- Wipe plaintext token immediately after single-use claim
  UPDATE pos_private.pairing_codes
  SET used_at = now(), device_token = ''
  WHERE code = v_clean;

  RETURN jsonb_build_object(
    'device_id', v_row.device_id,
    'device_token', v_row.device_token,
    'device_name', v_row.device_name,
    'station', v_row.station,
    'paired_at', now()
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_claim_pairing_code(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_claim_pairing_code(text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
