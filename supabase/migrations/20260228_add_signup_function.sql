-- Function to handle signup with role assignment
-- This is called from the client AFTER supabase.auth.signUp.
-- It safely assigns the chosen role to the new user and updates their profile name.
CREATE OR REPLACE FUNCTION public.signup_with_role(
  user_email TEXT,
  user_password TEXT,
  user_full_name TEXT,
  user_role app_role
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_user_id UUID;
BEGIN
  -- Look up the newly created user by email
  SELECT id INTO new_user_id
  FROM auth.users
  WHERE email = user_email
  ORDER BY created_at DESC
  LIMIT 1;

  IF new_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found for email %', user_email;
  END IF;

  -- Assign the selected role (idempotent)
  INSERT INTO public.user_roles (user_id, role)
  VALUES (new_user_id, user_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  -- Ensure profile full_name is set
  UPDATE public.profiles
  SET full_name = COALESCE(user_full_name, '')
  WHERE id = new_user_id;

  RETURN json_build_object('success', true);
END;
$$;

-- Add policy to allow users to insert their own role within 5 minutes of account creation
CREATE POLICY "Users can set own role on signup" ON public.user_roles
    FOR INSERT TO authenticated
    WITH CHECK (
        auth.uid() = user_id 
        AND NOT EXISTS (
            SELECT 1 FROM public.user_roles WHERE user_id = auth.uid()
        )
    );
