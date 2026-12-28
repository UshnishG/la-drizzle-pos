-- La Drizzle POS — Invite-only Administrator Onboarding
-- Existing Admins (role = 'owner') invite new Admin emails from the Admin panel.
-- No public self-signup or self-promotion to Admin is permitted.

BEGIN;

CREATE TABLE IF NOT EXISTS public.admin_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND email LIKE '%@%'),
  full_name text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz
);

ALTER TABLE public.admin_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_invitations FROM PUBLIC, anon, authenticated;
REVOKE DELETE, TRUNCATE ON public.admin_invitations FROM service_role;
GRANT SELECT, INSERT, UPDATE ON public.admin_invitations TO authenticated, service_role;

DROP POLICY IF EXISTS pos_admin_read ON public.admin_invitations;
DROP POLICY IF EXISTS pos_admin_insert ON public.admin_invitations;
DROP POLICY IF EXISTS pos_admin_update ON public.admin_invitations;
CREATE POLICY pos_admin_read ON public.admin_invitations FOR SELECT TO authenticated USING (public.pos_is_admin());
CREATE POLICY pos_admin_insert ON public.admin_invitations FOR INSERT TO authenticated WITH CHECK (public.pos_is_admin());
CREATE POLICY pos_admin_update ON public.admin_invitations FOR UPDATE TO authenticated USING (public.pos_is_admin()) WITH CHECK (public.pos_is_admin());

DROP TRIGGER IF EXISTS pos_audit ON public.admin_invitations;
CREATE TRIGGER pos_audit AFTER INSERT OR UPDATE OR DELETE ON public.admin_invitations
  FOR EACH ROW EXECUTE FUNCTION public.pos_audit_change();

-- List current Admins safely (Admin only)
CREATE OR REPLACE FUNCTION public.pos_admin_list_admins()
RETURNS TABLE(user_id uuid, email text, full_name text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  RETURN QUERY
    SELECT u.id, u.email::text, coalesce(p.full_name, '')::text, u.created_at
    FROM public.user_roles ur
    JOIN auth.users u ON u.id = ur.user_id
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE ur.role::text = 'owner'
    ORDER BY u.created_at ASC;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_list_admins() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_list_admins() TO authenticated;

-- Invite a new Admin email (Admin only)
CREATE OR REPLACE FUNCTION public.pos_admin_invite_admin(p_email text, p_full_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_email text := lower(trim(coalesce(p_email, '')));
  v_inv public.admin_invitations%ROWTYPE;
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  IF v_email = '' OR v_email NOT LIKE '%_@_%._%' THEN
    RAISE EXCEPTION 'Enter a valid email address';
  END IF;

  INSERT INTO public.admin_invitations(email, full_name, status, invited_by)
  VALUES (v_email, nullif(trim(coalesce(p_full_name, '')), ''), 'pending', auth.uid())
  ON CONFLICT (email) DO UPDATE
    SET full_name = coalesce(nullif(trim(coalesce(p_full_name, '')), ''), public.admin_invitations.full_name),
        status = CASE WHEN public.admin_invitations.status = 'accepted' THEN 'accepted' ELSE 'pending' END,
        invited_by = auth.uid()
  RETURNING * INTO v_inv;

  -- If this email already exists in auth.users, grant owner immediately on next accept or right now
  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) AND v_inv.status = 'pending' THEN
    DECLARE v_uid uuid;
    BEGIN
      SELECT id INTO v_uid FROM auth.users WHERE lower(email) = v_email LIMIT 1;
      INSERT INTO public.user_roles(user_id, role) VALUES (v_uid, 'owner') ON CONFLICT DO NOTHING;
      UPDATE public.admin_invitations
        SET status = 'accepted', accepted_user_id = v_uid, accepted_at = now()
        WHERE id = v_inv.id
        RETURNING * INTO v_inv;
    END;
  END IF;

  RETURN to_jsonb(v_inv);
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_invite_admin(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_invite_admin(text, text) TO authenticated;

-- Revoke a pending Admin invite (Admin only)
CREATE OR REPLACE FUNCTION public.pos_admin_revoke_invite(p_invite_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Admin required'; END IF;
  UPDATE public.admin_invitations
    SET status = 'revoked'
    WHERE id = p_invite_id AND status = 'pending';
END;
$$;
REVOKE ALL ON FUNCTION public.pos_admin_revoke_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_admin_revoke_invite(uuid) TO authenticated;

-- Server-only check used by pos-api before sending OTP with shouldCreateUser=true
CREATE OR REPLACE FUNCTION public.pos_check_admin_invite_exists(p_email text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_invitations
    WHERE email = lower(trim(coalesce(p_email, ''))) AND status = 'pending'
  );
$$;
REVOKE ALL ON FUNCTION public.pos_check_admin_invite_exists(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_check_admin_invite_exists(text) TO service_role;

-- Authenticated user accepts their own pending invitation after email verification
CREATE OR REPLACE FUNCTION public.pos_accept_admin_invite()
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_inv public.admin_invitations%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN false; END IF;
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = v_uid;
  IF v_email IS NULL THEN RETURN false; END IF;

  SELECT * INTO v_inv
  FROM public.admin_invitations
  WHERE email = v_email AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN public.pos_is_admin();
  END IF;

  INSERT INTO public.user_roles(user_id, role) VALUES (v_uid, 'owner') ON CONFLICT DO NOTHING;
  IF v_inv.full_name IS NOT NULL AND length(trim(v_inv.full_name)) > 0 THEN
    UPDATE public.profiles SET full_name = v_inv.full_name WHERE id = v_uid AND coalesce(trim(full_name), '') = '';
  END IF;
  UPDATE public.admin_invitations
    SET status = 'accepted', accepted_user_id = v_uid, accepted_at = now()
    WHERE id = v_inv.id;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.pos_accept_admin_invite() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_accept_admin_invite() TO authenticated;

COMMIT;
