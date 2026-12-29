-- La Drizzle POS — Streamlined 6-digit pairing: reissue for existing devices + live claim status

BEGIN;

-- Update pos_pair_device_easy so used codes stay briefly (10 min) for live Admin confirmation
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

  DELETE FROM pos_private.pairing_codes
  WHERE expires_at < now() - interval '5 minutes'
     OR (used_at IS NOT NULL AND used_at < now() - interval '10 minutes');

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

-- Admin-only: rotate token + revoke active sessions + issue a fresh 6-digit code for an existing device
CREATE OR REPLACE FUNCTION public.pos_reissue_pairing_code(p_device_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_dev public.pos_devices%ROWTYPE;
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_code text;
  v_expires timestamptz := now() + interval '15 minutes';
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;

  SELECT * INTO v_dev FROM public.pos_devices WHERE id = p_device_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Device not found'; END IF;
  IF NOT v_dev.is_active THEN RAISE EXCEPTION 'Reactivate this device before generating a pairing code'; END IF;

  -- Cleanly rotate credential & revoke old sessions so any lost/cleared tablet is locked out
  INSERT INTO pos_private.device_credentials(device_id, token_hash)
  VALUES (v_dev.id, sha256(convert_to(v_token, 'UTF8')))
  ON CONFLICT (device_id) DO UPDATE SET token_hash = EXCLUDED.token_hash;

  UPDATE public.pos_sessions SET ended_at = now()
  WHERE device_id = v_dev.id AND ended_at IS NULL;

  DELETE FROM pos_private.pairing_codes
  WHERE device_id = v_dev.id AND used_at IS NULL;

  DELETE FROM pos_private.pairing_codes
  WHERE expires_at < now() - interval '5 minutes'
     OR (used_at IS NOT NULL AND used_at < now() - interval '10 minutes');

  LOOP
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM pos_private.pairing_codes WHERE code = v_code);
  END LOOP;

  INSERT INTO pos_private.pairing_codes(code, device_id, device_token, device_name, station, expires_at)
  VALUES (v_code, v_dev.id, v_token, v_dev.name, v_dev.station, v_expires);

  RETURN jsonb_build_object(
    'device_id', v_dev.id,
    'device_token', v_token,
    'pairing_code', v_code,
    'expires_at', v_expires,
    'name', v_dev.name,
    'station', v_dev.station
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_reissue_pairing_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_reissue_pairing_code(uuid) TO authenticated;

-- Admin-only: live status of a generated pairing code (never exposes device_token)
CREATE OR REPLACE FUNCTION public.pos_pairing_code_status(p_code text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_clean text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g');
  v_row pos_private.pairing_codes%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  SELECT * INTO v_row FROM pos_private.pairing_codes WHERE code = v_clean;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('exists', false, 'claimed', false, 'expired', true, 'claimed_at', NULL);
  END IF;
  RETURN jsonb_build_object(
    'exists', true,
    'claimed', v_row.used_at IS NOT NULL,
    'expired', v_row.used_at IS NULL AND v_row.expires_at <= now(),
    'claimed_at', v_row.used_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pos_pairing_code_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_pairing_code_status(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
