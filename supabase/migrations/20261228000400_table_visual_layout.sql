-- La Drizzle POS — Visual Floor Plan Layout coordinates & table shapes
-- Safe additive migration preserving all existing tables, visits, orders and QR tokens.

BEGIN;

ALTER TABLE public.tables
  ADD COLUMN IF NOT EXISTS pos_x numeric(6,2),
  ADD COLUMN IF NOT EXISTS pos_y numeric(6,2),
  ADD COLUMN IF NOT EXISTS shape text NOT NULL DEFAULT 'square' CHECK (shape IN ('square', 'round', 'rect')),
  ADD COLUMN IF NOT EXISTS width_px int NOT NULL DEFAULT 108 CHECK (width_px BETWEEN 64 AND 260),
  ADD COLUMN IF NOT EXISTS height_px int NOT NULL DEFAULT 88 CHECK (height_px BETWEEN 64 AND 200);

-- Auto-arrange existing tables that have no saved visual position into a neat grid per section
WITH ranked AS (
  SELECT id,
         row_number() OVER (PARTITION BY coalesce(section_id::text, 'none') ORDER BY number) - 1 AS idx
  FROM public.tables
  WHERE pos_x IS NULL OR pos_y IS NULL
)
UPDATE public.tables t
SET pos_x = round((10 + (r.idx % 4) * 23)::numeric, 2),
    pos_y = round((12 + floor(r.idx / 4) * 24)::numeric, 2)
FROM ranked r
WHERE t.id = r.id;

COMMIT;
