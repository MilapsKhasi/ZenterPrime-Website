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
  IF v_plan NOT IN (
    'STANDARD_MONTHLY',
    'STANDARD_YEARLY',
    'STANDARD_LIFETIME',
    'PROFESSIONAL_MONTHLY',
    'PROFESSIONAL_YEARLY',
    'PROFESSIONAL_LIFETIME'
  ) THEN
    RAISE EXCEPTION 'Invalid license plan.' USING ERRCODE = '22023';
  END IF;

  -- Prevent duplicate pending reservations for the same customer email, business name, and plan
  SELECT lr.id, lr.email, lr.business_name, lr.plan, lr.status, lr.created_at
  INTO v_existing
  FROM public.license_reservation lr
  WHERE pg_catalog.lower(lr.email) = v_email
    AND pg_catalog.lower(lr.business_name) = pg_catalog.lower(v_business_name)
    AND lr.plan = v_plan
    AND lr.status IN ('reserved', 'pending_payment')
  ORDER BY lr.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY
    SELECT
      v_existing.id::text,
      v_existing.email::text,
      v_existing.business_name::text,
      v_existing.plan::text,
      v_existing.status::text,
      v_existing.created_at::timestamptz,
      true;
    RETURN;
  END IF;

  INSERT INTO public.license_reservation AS lr (
    email,
    business_name,
    pin_hash,
    plan,
    status
  )
  VALUES (
    v_email,
    v_business_name,
    v_pin_hash,
    v_plan,
    'reserved'
  )
  RETURNING lr.id, lr.created_at INTO v_new_id, v_created_at;

  RETURN QUERY
  SELECT
    v_new_id::text,
    v_email::text,
    v_business_name::text,
    v_plan::text,
    'reserved'::text,
    coalesce(v_created_at, clock_timestamp()),
    false;
END;
$$;

REVOKE ALL ON FUNCTION public.create_license_purchase_step1(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_license_purchase_step1(text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_license_purchase_step1(text, text, text, text) TO anon;
