-- ZenterPrime: Populate & Enforce expected_amount_paise on public.license_reservation
-- Maps each reservation's plan to its authoritative amount in paise (INR * 100):
--   STANDARD_MONTHLY      -> 49900   (499 INR)
--   STANDARD_YEARLY       -> 499900  (4,999 INR)
--   STANDARD_LIFETIME     -> 2499900 (24,999 INR)
--   PROFESSIONAL_MONTHLY  -> 99900   (999 INR)
--   PROFESSIONAL_YEARLY   -> 999900  (9,999 INR)
--   PROFESSIONAL_LIFETIME -> 4999900 (49,999 INR)

ALTER TABLE public.license_reservation
  ADD COLUMN IF NOT EXISTS expected_amount_paise integer;

CREATE OR REPLACE FUNCTION public.resolve_plan_expected_amount_paise(p_plan text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE pg_catalog.upper(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_plan, '')), '[\s-]+', '_', 'g'))
    WHEN 'STANDARD_MONTHLY' THEN 49900
    WHEN 'STANDARD_YEARLY' THEN 499900
    WHEN 'STANDARD_LIFETIME' THEN 2499900
    WHEN 'PROFESSIONAL_MONTHLY' THEN 99900
    WHEN 'PROFESSIONAL_YEARLY' THEN 999900
    WHEN 'PROFESSIONAL_LIFETIME' THEN 4999900
    ELSE NULL
  END;
$$;

-- Backfill expected_amount_paise for all existing entries in public.license_reservation based on plan
UPDATE public.license_reservation
SET expected_amount_paise = public.resolve_plan_expected_amount_paise(plan)
WHERE public.resolve_plan_expected_amount_paise(plan) IS NOT NULL
  AND expected_amount_paise IS DISTINCT FROM public.resolve_plan_expected_amount_paise(plan);

-- Automatically set and maintain expected_amount_paise on every INSERT or UPDATE
CREATE OR REPLACE FUNCTION public.set_license_reservation_expected_amount_paise()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount_paise integer;
BEGIN
  v_amount_paise := public.resolve_plan_expected_amount_paise(NEW.plan);
  IF v_amount_paise IS NOT NULL THEN
    NEW.expected_amount_paise := v_amount_paise;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_license_reservation_expected_amount_paise ON public.license_reservation;
CREATE TRIGGER trg_license_reservation_expected_amount_paise
  BEFORE INSERT OR UPDATE OF plan, expected_amount_paise ON public.license_reservation
  FOR EACH ROW
  EXECUTE FUNCTION public.set_license_reservation_expected_amount_paise();

-- Update create_license_purchase_step1 RPC to store and return expected_amount_paise
DROP FUNCTION IF EXISTS public.create_license_purchase_step1(text, text, text, text);

CREATE OR REPLACE FUNCTION public.create_license_purchase_step1(
  p_email text,
  p_business_name text,
  p_pin_hash text,
  p_plan text
)
RETURNS TABLE (
  purchase_id text,
  email text,
  business_name text,
  plan text,
  status text,
  expected_amount_paise integer,
  created_at timestamptz,
  already_exists boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_email text;
  v_business_name text;
  v_pin_hash text;
  v_plan text;
  v_expected_amount_paise integer;
  v_existing record;
  v_new_id uuid;
  v_created_at timestamptz;
BEGIN
  v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  IF v_email = ''
    OR pg_catalog.char_length(v_email) > 254
    OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'
  THEN
    RAISE EXCEPTION 'Invalid email address.' USING ERRCODE = '22023';
  END IF;

  v_business_name := pg_catalog.btrim(
    pg_catalog.regexp_replace(coalesce(p_business_name, ''), '[[:cntrl:]]', '', 'g')
  );
  IF pg_catalog.char_length(v_business_name) < 2
    OR pg_catalog.char_length(v_business_name) > 140
  THEN
    RAISE EXCEPTION 'Business name must be between 2 and 140 characters.' USING ERRCODE = '22023';
  END IF;

  v_pin_hash := pg_catalog.btrim(coalesce(p_pin_hash, ''));
  IF v_pin_hash = ''
    OR pg_catalog.char_length(v_pin_hash) > 255
    OR v_pin_hash !~ '^\$argon2id\$v=[0-9]+\$m=[0-9]+,t=[0-9]+,p=[0-9]+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$'
  THEN
    RAISE EXCEPTION 'Invalid Argon2id PIN hash.' USING ERRCODE = '22023';
  END IF;

  v_plan := pg_catalog.upper(pg_catalog.btrim(coalesce(p_plan, '')));
  v_expected_amount_paise := public.resolve_plan_expected_amount_paise(v_plan);
  IF v_expected_amount_paise IS NULL THEN
    RAISE EXCEPTION 'Invalid license plan.' USING ERRCODE = '22023';
  END IF;

  SELECT lr.id, lr.email, lr.business_name, lr.plan, lr.status, lr.expected_amount_paise, lr.created_at
  INTO v_existing
  FROM public.license_reservation lr
  WHERE pg_catalog.lower(lr.email) = v_email
    AND pg_catalog.lower(lr.business_name) = pg_catalog.lower(v_business_name)
    AND lr.plan = v_plan
    AND lr.status IN ('reserved', 'pending_payment')
  ORDER BY lr.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_existing.expected_amount_paise IS DISTINCT FROM v_expected_amount_paise THEN
      UPDATE public.license_reservation
      SET expected_amount_paise = v_expected_amount_paise
      WHERE id = v_existing.id;
    END IF;

    RETURN QUERY
    SELECT
      v_existing.id::text,
      v_existing.email::text,
      v_existing.business_name::text,
      v_existing.plan::text,
      v_existing.status::text,
      v_expected_amount_paise,
      v_existing.created_at::timestamptz,
      true;
    RETURN;
  END IF;

  INSERT INTO public.license_reservation AS lr (
    email,
    business_name,
    pin_hash,
    plan,
    status,
    expected_amount_paise
  )
  VALUES (
    v_email,
    v_business_name,
    v_pin_hash,
    v_plan,
    'reserved',
    v_expected_amount_paise
  )
  RETURNING lr.id, lr.created_at INTO v_new_id, v_created_at;

  RETURN QUERY
  SELECT
    v_new_id::text,
    v_email::text,
    v_business_name::text,
    v_plan::text,
    'reserved'::text,
    v_expected_amount_paise,
    coalesce(v_created_at, clock_timestamp()),
    false;
END;
$$;

REVOKE ALL ON FUNCTION public.create_license_purchase_step1(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_license_purchase_step1(text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_license_purchase_step1(text, text, text, text) TO anon;
