
-- Role enum
CREATE TYPE public.app_role AS ENUM ('owner', 'staff', 'kitchen');

-- User roles table (separate from profiles per security best practice)
CREATE TABLE public.user_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    role app_role NOT NULL,
    UNIQUE (user_id, role)
);
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Security definer function for role checks
CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role app_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  )
$$;

-- Profiles table
CREATE TABLE public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Auto-create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', ''));
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Tables (restaurant tables)
CREATE TABLE public.tables (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    number INT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'reserved'))
);
ALTER TABLE public.tables ENABLE ROW LEVEL SECURITY;

-- Menu items
CREATE TABLE public.menu_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price NUMERIC(10,2) NOT NULL,
    is_available BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;

-- Orders
CREATE TABLE public.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    table_id UUID REFERENCES public.tables(id) NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'preparing', 'ready', 'served', 'paid')),
    subtotal NUMERIC(10,2) NOT NULL DEFAULT 0,
    tax NUMERIC(10,2) NOT NULL DEFAULT 0,
    total NUMERIC(10,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID REFERENCES auth.users(id)
);
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- Order items
CREATE TABLE public.order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE NOT NULL,
    menu_item_id UUID REFERENCES public.menu_items(id) NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    special_instructions TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'preparing', 'ready', 'served')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

-- Enable realtime for orders and order_items
ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items;
ALTER PUBLICATION supabase_realtime ADD TABLE public.tables;

-- RLS Policies

-- user_roles: users can read their own roles, owner can manage all
CREATE POLICY "Users can read own roles" ON public.user_roles
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

CREATE POLICY "Owners can manage all roles" ON public.user_roles
    FOR ALL TO authenticated
    USING (public.has_role(auth.uid(), 'owner'));

-- profiles: users can read/update own profile
CREATE POLICY "Users can read own profile" ON public.profiles
    FOR SELECT TO authenticated
    USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON public.profiles
    FOR UPDATE TO authenticated
    USING (auth.uid() = id);

-- tables: all authenticated can read, staff/owner can update
CREATE POLICY "Authenticated can read tables" ON public.tables
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "Staff and owners can update tables" ON public.tables
    FOR UPDATE TO authenticated
    USING (public.has_role(auth.uid(), 'staff') OR public.has_role(auth.uid(), 'owner'));

CREATE POLICY "Owners can manage tables" ON public.tables
    FOR ALL TO authenticated
    USING (public.has_role(auth.uid(), 'owner'));

-- menu_items: all authenticated can read, owner can manage
CREATE POLICY "Authenticated can read menu" ON public.menu_items
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "Owners can manage menu" ON public.menu_items
    FOR ALL TO authenticated
    USING (public.has_role(auth.uid(), 'owner'));

-- orders: authenticated can read, staff can insert, kitchen/owner can update
CREATE POLICY "Authenticated can read orders" ON public.orders
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "Staff can insert orders" ON public.orders
    FOR INSERT TO authenticated
    WITH CHECK (public.has_role(auth.uid(), 'staff') OR public.has_role(auth.uid(), 'owner'));

CREATE POLICY "Kitchen and owners can update orders" ON public.orders
    FOR UPDATE TO authenticated
    USING (public.has_role(auth.uid(), 'kitchen') OR public.has_role(auth.uid(), 'owner'));

CREATE POLICY "Owners can delete orders" ON public.orders
    FOR DELETE TO authenticated
    USING (public.has_role(auth.uid(), 'owner'));

-- order_items: authenticated can read, staff can insert, kitchen/owner can update
CREATE POLICY "Authenticated can read order items" ON public.order_items
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "Staff can insert order items" ON public.order_items
    FOR INSERT TO authenticated
    WITH CHECK (public.has_role(auth.uid(), 'staff') OR public.has_role(auth.uid(), 'owner'));

CREATE POLICY "Kitchen and owners can update order items" ON public.order_items
    FOR UPDATE TO authenticated
    USING (public.has_role(auth.uid(), 'kitchen') OR public.has_role(auth.uid(), 'owner'));

CREATE POLICY "Owners can delete order items" ON public.order_items
    FOR DELETE TO authenticated
    USING (public.has_role(auth.uid(), 'owner'));

-- Seed restaurant tables
INSERT INTO public.tables (number, status) VALUES
    (1, 'available'), (2, 'available'), (3, 'available'), (4, 'available'),
    (5, 'available'), (6, 'available'), (7, 'available'), (8, 'available'),
    (9, 'available'), (10, 'available'), (11, 'available'), (12, 'available');

-- Seed menu items
INSERT INTO public.menu_items (name, category, price) VALUES
    ('Truffle Fries', 'Starters', 12.00),
    ('Burrata Salad', 'Starters', 16.00),
    ('Soup of the Day', 'Starters', 10.00),
    ('Wagyu Burger', 'Mains', 28.00),
    ('Grilled Salmon', 'Mains', 32.00),
    ('Mushroom Risotto', 'Mains', 24.00),
    ('Filet Mignon', 'Mains', 45.00),
    ('Lobster Pasta', 'Mains', 38.00),
    ('Tiramisu', 'Desserts', 14.00),
    ('Crème Brûlée', 'Desserts', 12.00),
    ('Chocolate Lava Cake', 'Desserts', 15.00),
    ('Espresso', 'Beverages', 4.00),
    ('Craft Lemonade', 'Beverages', 7.00),
    ('House Red Wine', 'Beverages', 14.00),
    ('Sparkling Water', 'Beverages', 5.00);
