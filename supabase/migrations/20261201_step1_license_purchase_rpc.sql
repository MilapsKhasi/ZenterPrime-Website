-- ZenterPrime Step 1 License Reservation RPC
-- Stores pending license purchase reservations strictly in public.license_reservation.
-- Does NOT insert purchase reservations into public.license_events or public.licenses.

ALTER TABLE public.license_reservation ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.license_reservation FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_con record;
BEGIN
  -- Replace legacy plan check constraint (e.g. license_purchases_plan_check) to accept uppercase plan names
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.license_reservation'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%plan%'
  LOOP
    EXECUTE format('ALTER TABLE public.license_reservation DROP CONSTRAINT %I', v_con.conname);
  END LOOP;

  UPDATE public.license_reservation
  SET plan = pg_catalog.upper(pg_catalog.btrim(plan))
  WHERE plan IS NOT NULL
    AND plan <> pg_catalog.upper(pg_catalog.btrim(plan));

  ALTER TABLE public.license_reservation
    ADD CONSTRAINT license_reservation_plan_check
    CHECK (
      plan IN (
        'STANDARD_MONTHLY',
        'STANDARD_YEARLY',
        'STANDARD_LIFETIME',
        'PROFESSIONAL_MONTHLY',
        'PROFESSIONAL_YEARLY',
        'PROFESSIONAL_LIFETIME'
      )
    );

  -- Ensure any existing status check constraint permits 'reserved' alongside 'pending_payment'
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.license_reservation'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%reserved%'
  LOOP
    EXECUTE format('ALTER TABLE public.license_reservation DROP CONSTRAINT %I', v_con.conname);
    ALTER TABLE public.license_reservation
      DROP CONSTRAINT IF EXISTS license_reservation_status_check;
    ALTER TABLE public.license_reservation
      ADD CONSTRAINT license_reservation_status_check
      CHECK (status IN ('reserved', 'pending_payment', 'paid', 'failed', 'cancelled', 'expired'));
  END LOOP;
END $$;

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

UPDATE public.license_reservation
SET expected_amount_paise = public.resolve_plan_expected_amount_paise(plan)
WHERE public.resolve_plan_expected_amount_paise(plan) IS NOT NULL
  AND expected_amount_paise IS DISTINCT FROM public.resolve_plan_expected_amount_paise(plan);

DROP FUNCTION IF EXISTS public.create_license_purchase_step1(text, text, text);
DROP FUNCTION IF EXISTS public.create_license_purchase_step1(text, text, text, text);
DROP FUNCTION IF EXISTS public.create_license_purchase_step1(text, text, text, text, text);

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
  -- Require an Argon2id PHC hash from the backend; never accept raw PINs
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

  -- Prevent duplicate pending reservations for the same customer email, business name, and plan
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
