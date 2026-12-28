-- La Drizzle POS — Convert legacy enum columns to text with CHECK constraints
-- Fixes: column "tax_type" is of type tax_type but expression is of type text
-- Also prevents payment_method enum crashes on 'credit' / 'other' tenders.
-- Preserves 100% of existing values cleanly.

BEGIN;

ALTER TABLE public.menu_items
  ALTER COLUMN tax_type DROP DEFAULT,
  ALTER COLUMN tax_type TYPE text USING tax_type::text,
  ALTER COLUMN tax_type SET DEFAULT 'none';

ALTER TABLE public.menu_items DROP CONSTRAINT IF EXISTS menu_items_tax_type_check;
ALTER TABLE public.menu_items
  ADD CONSTRAINT menu_items_tax_type_check CHECK (tax_type IN ('food_gst', 'alcohol_vat', 'none'));

ALTER TABLE public.order_items
  ALTER COLUMN tax_type DROP DEFAULT,
  ALTER COLUMN tax_type TYPE text USING tax_type::text,
  ALTER COLUMN tax_type SET DEFAULT 'none';

ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_tax_type_check;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_tax_type_check CHECK (tax_type IS NULL OR tax_type IN ('food_gst', 'alcohol_vat', 'none'));

ALTER TABLE public.orders
  ALTER COLUMN payment_method DROP DEFAULT,
  ALTER COLUMN payment_method TYPE text USING payment_method::text;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_payment_method_check CHECK (
    payment_method IS NULL OR payment_method IN ('cash', 'card', 'upi', 'split', 'credit', 'other')
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
