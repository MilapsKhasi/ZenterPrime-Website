-- ZenterPrime Final License Architecture Migration
-- Implements full reservation -> Razorpay order -> license_payments -> SHA-256 licenses flow
-- Supports both service_role backend execution and hardened SECURITY DEFINER RPCs.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Ensure license_reservation has all required columns & plan pricing helper
ALTER TABLE public.license_reservation
  ADD COLUMN IF NOT EXISTS razorpay_order_id text,
  ADD COLUMN IF NOT EXISTS expected_amount_paise integer,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS converted_license_id uuid,
  ADD COLUMN IF NOT EXISTS converted_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.license_reservation'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%plan%'
  LOOP
    EXECUTE format('ALTER TABLE public.license_reservation DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  UPDATE public.license_reservation
  SET plan = CASE pg_catalog.upper(pg_catalog.regexp_replace(pg_catalog.btrim(plan), '[\s-]+', '_', 'g'))
    WHEN 'EDUCATIONAL' THEN 'STANDARD_MONTHLY'
    WHEN 'STANDARD' THEN 'STANDARD_YEARLY'
    WHEN 'MONTHLY' THEN 'PROFESSIONAL_MONTHLY'
    WHEN 'YEARLY' THEN 'PROFESSIONAL_YEARLY'
    WHEN 'LIFETIME' THEN 'PROFESSIONAL_LIFETIME'
    ELSE pg_catalog.upper(pg_catalog.regexp_replace(pg_catalog.btrim(plan), '[\s-]+', '_', 'g'))
  END
  WHERE plan IS NOT NULL;

  ALTER TABLE public.license_reservation
    ADD CONSTRAINT license_reservation_plan_check
    CHECK (
      plan IN (
        'TEST_1_INR',
        'STANDARD_MONTHLY',
        'STANDARD_YEARLY',
        'STANDARD_LIFETIME',
        'PROFESSIONAL_MONTHLY',
        'PROFESSIONAL_YEARLY',
        'PROFESSIONAL_LIFETIME'
      )
    ) NOT VALID;
END $$;

CREATE OR REPLACE FUNCTION public.resolve_plan_expected_amount_paise(p_plan text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE pg_catalog.upper(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_plan, '')), '[\s-]+', '_', 'g'))
    WHEN 'TEST_1_INR' THEN 100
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

-- 2. Ensure license_payments stores razorpay_signature and accepts 'paid' / 'failed'
ALTER TABLE public.license_payments
  ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES public.license_reservation(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS razorpay_order_id text,
  ADD COLUMN IF NOT EXISTS payment_id text,
  ADD COLUMN IF NOT EXISTS razorpay_signature text,
  ADD COLUMN IF NOT EXISTS amount_paise integer,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS customer_email text,
  ADD COLUMN IF NOT EXISTS business_name text,
  ADD COLUMN IF NOT EXISTS plan text,
  ADD COLUMN IF NOT EXISTS billing_period text,
  ADD COLUMN IF NOT EXISTS order_ref text,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS provider_order_id text,
  ADD COLUMN IF NOT EXISTS provider_payment_id text,
  ADD COLUMN IF NOT EXISTS amount_paid integer,
  ADD COLUMN IF NOT EXISTS z_pin_hash text,
  ADD COLUMN IF NOT EXISTS provider_payload jsonb,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.license_payments'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%payment_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.license_payments DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.license_payments
    ADD CONSTRAINT license_payments_status_check
    CHECK (payment_status IN ('paid', 'failed', 'pending', 'refunded', 'succeeded'));

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'license_payments_payment_id_unique') THEN
    ALTER TABLE public.license_payments
      ADD CONSTRAINT license_payments_payment_id_unique UNIQUE (payment_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_license_payments_order_id
  ON public.license_payments (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

-- 3. Step 1 Reservation RPC (supports raw PIN hashed with pgcrypto bcrypt so login/lookup works natively)
DROP FUNCTION IF EXISTS public.zp_create_reservation_step1(text, text, text, text);

CREATE OR REPLACE FUNCTION public.zp_create_reservation_step1(
  p_email text,
  p_business_name text,
  p_raw_pin text,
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
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_business_name text := btrim(regexp_replace(coalesce(p_business_name, ''), '[[:cntrl:]]', '', 'g'));
  v_pin text := btrim(coalesce(p_raw_pin, ''));
  v_plan text := upper(regexp_replace(btrim(coalesce(p_plan, '')), '[\s-]+', '_', 'g'));
  v_expected_amount_paise integer;
  v_pin_hash text;
  v_existing public.license_reservation%ROWTYPE;
  v_new_id uuid;
  v_created_at timestamptz;
BEGIN
  IF v_email = ''
    OR char_length(v_email) > 254
    OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'
  THEN
    RAISE EXCEPTION 'Invalid email address.' USING ERRCODE = '22023';
  END IF;

  IF char_length(v_business_name) < 2 OR char_length(v_business_name) > 140 THEN
    RAISE EXCEPTION 'Business name must be between 2 and 140 characters.' USING ERRCODE = '22023';
  END IF;

  IF v_pin !~ '^\d{4,6}$' THEN
    RAISE EXCEPTION 'Security Z-PIN must be 4 to 6 numeric digits.' USING ERRCODE = '22023';
  END IF;

  v_expected_amount_paise := public.resolve_plan_expected_amount_paise(v_plan);
  IF v_expected_amount_paise IS NULL THEN
    RAISE EXCEPTION 'Invalid license plan.' USING ERRCODE = '22023';
  END IF;

  v_pin_hash := crypt(v_pin, gen_salt('bf', 10));

  SELECT *
  INTO v_existing
  FROM public.license_reservation lr
  WHERE lower(lr.email) = v_email
    AND lower(lr.business_name) = lower(v_business_name)
    AND lr.plan = v_plan
    AND lr.status IN ('reserved', 'pending_payment', 'failed')
  ORDER BY lr.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.license_reservation
    SET pin_hash = v_pin_hash,
        expected_amount_paise = v_expected_amount_paise,
        status = 'reserved',
        updated_at = clock_timestamp()
    WHERE id = v_existing.id;

    RETURN QUERY
    SELECT
      v_existing.id::text,
      v_existing.email::text,
      v_existing.business_name::text,
      v_existing.plan::text,
      'reserved'::text,
      v_expected_amount_paise,
      v_existing.created_at::timestamptz,
      true;
    RETURN;
  END IF;

  INSERT INTO public.license_reservation (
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
  RETURNING id, public.license_reservation.created_at INTO v_new_id, v_created_at;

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

REVOKE ALL ON FUNCTION public.zp_create_reservation_step1(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_create_reservation_step1(text, text, text, text) TO anon, service_role;

-- Re-grant create_license_purchase_step1 to anon + service_role for backward compatibility
GRANT EXECUTE ON FUNCTION public.create_license_purchase_step1(text, text, text, text) TO anon, service_role;

-- 4. Attach Razorpay order_id to license_reservation when user clicks Pay
DROP FUNCTION IF EXISTS public.zp_attach_order_to_reservation(uuid, text, integer, text);

CREATE OR REPLACE FUNCTION public.zp_attach_order_to_reservation(
  p_reservation_id uuid,
  p_razorpay_order_id text,
  p_expected_amount_paise integer,
  p_currency text DEFAULT 'INR'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id text := btrim(coalesce(p_razorpay_order_id, ''));
  v_currency text := upper(btrim(coalesce(p_currency, 'INR')));
  v_res public.license_reservation%ROWTYPE;
BEGIN
  IF p_reservation_id IS NULL OR v_order_id = '' THEN
    RETURN false;
  END IF;

  UPDATE public.license_reservation lr
  SET razorpay_order_id = v_order_id,
      expected_amount_paise = coalesce(public.resolve_plan_expected_amount_paise(lr.plan), p_expected_amount_paise),
      currency = v_currency,
      status = 'pending_payment',
      updated_at = clock_timestamp()
  WHERE lr.id = p_reservation_id
    AND lr.status IN ('reserved', 'pending_payment', 'failed')
  RETURNING * INTO v_res;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.license_events (
    reservation_id, actor_email, razorpay_order_id, event_type, event_details
  )
  VALUES (
    v_res.id,
    lower(v_res.email),
    v_order_id,
    'order_created',
    jsonb_build_object(
      'plan', v_res.plan,
      'expected_amount_paise', v_res.expected_amount_paise,
      'currency', v_currency
    )
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.zp_attach_order_to_reservation(uuid, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_attach_order_to_reservation(uuid, text, integer, text) TO anon, service_role;

-- 5. Update zp_issue_license_atomic to record payment_status = 'paid', razorpay_signature, and reservation status = 'paid'
DROP FUNCTION IF EXISTS public.zp_issue_license_atomic(text, text, integer, text, text, text, text, text, jsonb);
DROP FUNCTION IF EXISTS public.zp_issue_license_atomic(text, text, integer, text, text, text, text, text, jsonb, text);

CREATE OR REPLACE FUNCTION public.zp_issue_license_atomic(
  p_razorpay_order_id text,
  p_payment_id text,
  p_amount_paise integer,
  p_currency text,
  p_license_key_hash text,
  p_license_key_hint text,
  p_gateway text DEFAULT 'razorpay',
  p_coupon_code text DEFAULT NULL,
  p_payment_metadata jsonb DEFAULT '{}'::jsonb,
  p_razorpay_signature text DEFAULT NULL
)
RETURNS TABLE (
  license_id uuid,
  reservation_id uuid,
  owner_email text,
  business_name text,
  plan text,
  billing_period text,
  edition text,
  status text,
  payment_status text,
  amount_paid integer,
  amount_paise integer,
  license_key_hint text,
  created_at timestamptz,
  expires_at timestamptz,
  payment_id text,
  razorpay_order_id text,
  already_issued boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_order_id text := btrim(coalesce(p_razorpay_order_id, ''));
  v_payment_id text := btrim(coalesce(p_payment_id, ''));
  v_signature text := nullif(btrim(coalesce(p_razorpay_signature, '')), '');
  v_currency text := upper(btrim(coalesce(p_currency, 'INR')));
  v_key_hash text := lower(btrim(coalesce(p_license_key_hash, '')));
  v_key_hint text := btrim(coalesce(p_license_key_hint, ''));
  v_coupon text := nullif(upper(btrim(coalesce(p_coupon_code, ''))), '');
  v_now timestamptz := clock_timestamp();
  v_existing public.licenses%ROWTYPE;
  v_res public.license_reservation%ROWTYPE;
  v_tier text;
  v_period text;
  v_edition text;
  v_expires_at timestamptz;
  v_amount_inr integer;
  v_new_license public.licenses%ROWTYPE;
  v_coupon_for text;
BEGIN
  IF v_order_id = '' OR v_payment_id = '' THEN
    RAISE EXCEPTION 'Order ID and Payment ID are required.' USING ERRCODE = '22023';
  END IF;

  IF v_key_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid license key hash format.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM public.licenses l
  WHERE l.payment_id = v_payment_id
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT
      v_existing.id, v_existing.reservation_id, v_existing.owner_email, v_existing.business_name,
      v_existing.plan, v_existing.billing_period, v_existing.edition, v_existing.status,
      v_existing.payment_status, v_existing.amount_paid, coalesce(v_existing.amount_paise, v_existing.amount_paid * 100),
      v_existing.license_key_hint, v_existing.created_at, v_existing.expires_at,
      v_existing.payment_id, v_existing.razorpay_order_id, true;
    RETURN;
  END IF;

  SELECT * INTO v_res
  FROM public.license_reservation lr
  WHERE lr.razorpay_order_id = v_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No matching reservation found for order %.', v_order_id USING ERRCODE = 'P0002';
  END IF;

  IF v_res.converted_license_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.licenses l
    WHERE l.id = v_res.converted_license_id
    LIMIT 1;

    IF FOUND THEN
      RETURN QUERY SELECT
        v_existing.id, v_existing.reservation_id, v_existing.owner_email, v_existing.business_name,
        v_existing.plan, v_existing.billing_period, v_existing.edition, v_existing.status,
        v_existing.payment_status, v_existing.amount_paid, coalesce(v_existing.amount_paise, v_existing.amount_paid * 100),
        v_existing.license_key_hint, v_existing.created_at, v_existing.expires_at,
        v_existing.payment_id, v_existing.razorpay_order_id, true;
      RETURN;
    END IF;
  END IF;

  IF v_res.expected_amount_paise IS NULL OR p_amount_paise <> v_res.expected_amount_paise THEN
    RAISE EXCEPTION 'Payment amount mismatch: expected % paise, got % paise.',
      coalesce(v_res.expected_amount_paise, -1), coalesce(p_amount_paise, -1)
      USING ERRCODE = '22023';
  END IF;

  IF upper(coalesce(v_res.currency, 'INR')) <> v_currency THEN
    RAISE EXCEPTION 'Payment currency mismatch.' USING ERRCODE = '22023';
  END IF;

  v_tier := CASE
    WHEN v_res.plan = 'TEST_1_INR' THEN 'standard'
    WHEN v_res.plan LIKE 'PROFESSIONAL_%' THEN 'professional'
    WHEN v_res.plan LIKE 'STANDARD_%' THEN 'standard'
    ELSE NULL
  END;
  v_period := CASE
    WHEN v_res.plan = 'TEST_1_INR' THEN 'monthly'
    WHEN v_res.plan LIKE '%_MONTHLY' THEN 'monthly'
    WHEN v_res.plan LIKE '%_YEARLY' THEN 'yearly'
    WHEN v_res.plan LIKE '%_LIFETIME' THEN 'lifetime'
    ELSE NULL
  END;

  IF v_tier IS NULL OR v_period IS NULL THEN
    RAISE EXCEPTION 'Reservation contains unsupported plan: %.', v_res.plan USING ERRCODE = '22023';
  END IF;

  IF v_coupon IS NOT NULL THEN
    IF v_period = 'lifetime' OR v_res.plan = 'TEST_1_INR' THEN
      RAISE EXCEPTION 'Coupons are not valid on this plan.' USING ERRCODE = '22023';
    END IF;

    v_coupon_for := CASE v_coupon
      WHEN 'NGTD-3960' THEN '1st Customer'
      WHEN 'ROTG-3579' THEN '2nd Customer'
      WHEN '2958-GEIC' THEN '3rd Customer'
      WHEN 'HYNX-2059' THEN '4th Customer'
      WHEN 'CORP-4020' THEN '5th Customer'
      ELSE NULL
    END;

    IF v_coupon_for IS NULL THEN
      RAISE EXCEPTION 'Invalid coupon code.' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.coupons c
      WHERE upper(btrim(c.coupon_code)) = v_coupon
        AND lower(btrim(c.registered_email)) <> lower(v_res.email)
    ) THEN
      RAISE EXCEPTION 'Coupon already used by another account.' USING ERRCODE = '23505';
    END IF;

    INSERT INTO public.coupons (coupon_for, coupon_code, registered_email, business_name, license_plan)
    VALUES (v_coupon_for, v_coupon, lower(v_res.email), v_res.business_name, v_res.plan)
    ON CONFLICT (coupon_code) DO NOTHING;
  END IF;

  v_edition := CASE
    WHEN v_res.plan = 'TEST_1_INR' THEN 'Live Payment Test (₹1)'
    ELSE initcap(v_tier) || ' ' || initcap(v_period)
  END;
  v_expires_at := CASE
    WHEN v_period = 'lifetime' THEN NULL
    WHEN v_period = 'yearly' THEN v_now + interval '1 year'
    ELSE v_now + interval '1 month'
  END;
  v_amount_inr := round(p_amount_paise / 100.0)::integer;

  INSERT INTO public.licenses (
    user_id, owner_user_id, owner_email, business_name,
    license_key, license_key_hash, license_key_hint, idempotency_key,
    edition, plan, billing_period, license_status, status,
    amount_paid, amount_paise, activated_at, expires_at,
    payment_id, payment_reference, razorpay_order_id, reservation_id,
    payment_status, z_pin_hash, metadata, created_at, updated_at
  )
  VALUES (
    NULL, NULL, lower(v_res.email), v_res.business_name,
    NULL, v_key_hash, v_key_hint, v_payment_id,
    v_edition, v_tier, v_period, 'pending_activation', 'pending_activation',
    v_amount_inr, p_amount_paise, NULL, v_expires_at,
    v_payment_id, v_payment_id, v_order_id, v_res.id,
    'paid', v_res.pin_hash,
    coalesce(p_payment_metadata, '{}'::jsonb) || jsonb_build_object(
      'gateway', p_gateway,
      'razorpay_order_id', v_order_id,
      'payment_id', v_payment_id,
      'reservation_id', v_res.id
    ),
    v_now, v_now
  )
  RETURNING * INTO v_new_license;

  INSERT INTO public.license_payments (
    order_ref, idempotency_key, provider, provider_order_id, provider_payment_id,
    razorpay_order_id, payment_id, razorpay_signature,
    customer_email, business_name, plan, billing_period,
    amount_paid, amount_paise, currency, payment_status,
    z_pin_hash, license_id, reservation_id, provider_payload, verified_at
  )
  VALUES (
    v_order_id, v_payment_id, p_gateway, v_order_id, v_payment_id,
    v_order_id, v_payment_id, v_signature,
    lower(v_res.email), v_res.business_name, v_tier, v_period,
    v_amount_inr, p_amount_paise, v_currency, 'paid',
    v_res.pin_hash, v_new_license.id, v_res.id, coalesce(p_payment_metadata, '{}'::jsonb), v_now
  )
  ON CONFLICT (payment_id) DO UPDATE
  SET license_id = EXCLUDED.license_id,
      payment_status = 'paid',
      razorpay_signature = coalesce(EXCLUDED.razorpay_signature, public.license_payments.razorpay_signature),
      verified_at = coalesce(public.license_payments.verified_at, v_now),
      updated_at = clock_timestamp();

  UPDATE public.license_reservation
  SET status = 'paid',
      converted_license_id = v_new_license.id,
      converted_at = v_now,
      updated_at = v_now
  WHERE id = v_res.id;

  INSERT INTO public.license_events (
    license_id, reservation_id, actor_email, razorpay_order_id, payment_id, event_type, event_details
  )
  VALUES
    (
      v_new_license.id, v_res.id, lower(v_res.email), v_order_id, v_payment_id,
      'payment_verified',
      jsonb_build_object('amount_paise', p_amount_paise, 'currency', v_currency, 'gateway', p_gateway)
    ),
    (
      v_new_license.id, v_res.id, lower(v_res.email), v_order_id, v_payment_id,
      'license_issued',
      jsonb_build_object('plan', v_tier, 'billing_period', v_period, 'expires_at', v_expires_at, 'key_hint', v_key_hint)
    );

  RETURN QUERY SELECT
    v_new_license.id, v_new_license.reservation_id, v_new_license.owner_email, v_new_license.business_name,
    v_new_license.plan, v_new_license.billing_period, v_new_license.edition, v_new_license.status,
    v_new_license.payment_status, v_new_license.amount_paid, v_new_license.amount_paise,
    v_new_license.license_key_hint, v_new_license.created_at, v_new_license.expires_at,
    v_new_license.payment_id, v_new_license.razorpay_order_id, false;

EXCEPTION
  WHEN unique_violation THEN
    SELECT * INTO v_existing
    FROM public.licenses l
    WHERE l.payment_id = v_payment_id
    LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT
        v_existing.id, v_existing.reservation_id, v_existing.owner_email, v_existing.business_name,
        v_existing.plan, v_existing.billing_period, v_existing.edition, v_existing.status,
        v_existing.payment_status, v_existing.amount_paid, coalesce(v_existing.amount_paise, v_existing.amount_paid * 100),
        v_existing.license_key_hint, v_existing.created_at, v_existing.expires_at,
        v_existing.payment_id, v_existing.razorpay_order_id, true;
      RETURN;
    END IF;
    RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.zp_issue_license_atomic(text, text, integer, text, text, text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_issue_license_atomic(text, text, integer, text, text, text, text, text, jsonb, text) TO service_role;

-- 6. Failed payment handler: records 'failed' in license_payments, creates NO license, keeps reservation 'reserved'
DROP FUNCTION IF EXISTS public.zp_record_failed_payment(text, text, text, jsonb);
DROP FUNCTION IF EXISTS public.zp_record_failed_payment(text, text, text, jsonb, text);

CREATE OR REPLACE FUNCTION public.zp_record_failed_payment(
  p_razorpay_order_id text,
  p_payment_id text DEFAULT NULL,
  p_reason text DEFAULT 'Payment failed',
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_razorpay_signature text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id text := btrim(coalesce(p_razorpay_order_id, ''));
  v_payment_id text := nullif(btrim(coalesce(p_payment_id, '')), '');
  v_signature text := nullif(btrim(coalesce(p_razorpay_signature, '')), '');
  v_reason text := left(btrim(coalesce(p_reason, 'Payment failed')), 500);
  v_res public.license_reservation%ROWTYPE;
  v_amount_paise integer := 0;
BEGIN
  IF v_order_id = '' THEN
    RETURN;
  END IF;

  SELECT * INTO v_res
  FROM public.license_reservation lr
  WHERE lr.razorpay_order_id = v_order_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_res.status IN ('converted', 'paid') OR v_res.converted_license_id IS NOT NULL THEN
    RETURN;
  END IF;

  v_amount_paise := coalesce(
    v_res.expected_amount_paise,
    public.resolve_plan_expected_amount_paise(v_res.plan),
    0
  );

  INSERT INTO public.license_payments (
    order_ref, idempotency_key, provider, provider_order_id, provider_payment_id,
    razorpay_order_id, payment_id, razorpay_signature,
    customer_email, business_name, plan, billing_period,
    amount_paid, amount_paise, currency, payment_status,
    z_pin_hash, license_id, reservation_id, failure_reason, provider_payload
  )
  VALUES (
    v_order_id,
    'fail_' || v_order_id || '_' || coalesce(v_payment_id, extract(epoch from clock_timestamp())::text),
    'razorpay',
    v_order_id,
    v_payment_id,
    v_order_id,
    v_payment_id,
    v_signature,
    lower(v_res.email),
    v_res.business_name,
    CASE WHEN v_res.plan LIKE 'PROFESSIONAL_%' THEN 'professional' ELSE 'standard' END,
    CASE WHEN v_res.plan LIKE '%_LIFETIME' THEN 'lifetime' WHEN v_res.plan LIKE '%_YEARLY' THEN 'yearly' ELSE 'monthly' END,
    round(v_amount_paise / 100.0)::integer,
    v_amount_paise,
    coalesce(v_res.currency, 'INR'),
    'failed',
    v_res.pin_hash,
    NULL,
    v_res.id,
    v_reason,
    coalesce(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (payment_id) DO UPDATE
  SET payment_status = CASE
        WHEN public.license_payments.payment_status IN ('paid', 'succeeded') THEN public.license_payments.payment_status
        ELSE 'failed'
      END,
      failure_reason = EXCLUDED.failure_reason,
      updated_at = clock_timestamp();

  -- Keep user's email in 'reserved' state so they can log in later to complete payment
  UPDATE public.license_reservation
  SET status = 'reserved',
      updated_at = clock_timestamp()
  WHERE id = v_res.id
    AND status NOT IN ('converted', 'paid')
    AND converted_license_id IS NULL;

  INSERT INTO public.license_events (
    reservation_id, actor_email, razorpay_order_id, payment_id, event_type, event_details
  )
  VALUES (
    v_res.id, lower(v_res.email), v_order_id, v_payment_id,
    'payment_failed',
    jsonb_build_object('reason', v_reason)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zp_record_failed_payment(text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_record_failed_payment(text, text, text, jsonb, text) TO anon, service_role;

-- 7. Reserved Account Login Lookup RPC (allows users whose payment failed to log in and complete payment)
DROP FUNCTION IF EXISTS public.zp_get_reserved_accounts_anon(text, text);

CREATE OR REPLACE FUNCTION public.zp_get_reserved_accounts_anon(
  p_email text,
  p_z_pin text
)
RETURNS TABLE (
  purchase_id uuid,
  email text,
  business_name text,
  plan text,
  status text,
  expected_amount_paise integer,
  razorpay_order_id text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_pin text := btrim(coalesce(p_z_pin, ''));
  v_now timestamptz := clock_timestamp();
  v_recent_failures integer := 0;
BEGIN
  IF char_length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' THEN
    RAISE EXCEPTION 'Please enter a valid registered email address.';
  END IF;

  IF v_pin !~ '^\d{4,6}$' THEN
    RAISE EXCEPTION 'Security Z-PIN must be 4 to 6 numeric digits.';
  END IF;

  SELECT count(*)
  INTO v_recent_failures
  FROM public.license_events e
  WHERE lower(e.actor_email) = v_email
    AND e.event_type = 'zpin_failed'
    AND e.created_at >= v_now - interval '15 minutes';

  IF v_recent_failures >= 8 THEN
    RAISE EXCEPTION 'Too many failed Security Z-PIN attempts. Please wait 15 minutes and try again.';
  END IF;

  RETURN QUERY
  SELECT
    lr.id,
    lr.email,
    lr.business_name,
    lr.plan,
    lr.status,
    coalesce(lr.expected_amount_paise, public.resolve_plan_expected_amount_paise(lr.plan)),
    lr.razorpay_order_id,
    lr.created_at
  FROM public.license_reservation lr
  WHERE lower(lr.email) = v_email
    AND lr.status IN ('reserved', 'pending_payment', 'failed')
    AND lr.converted_license_id IS NULL
    AND lr.pin_hash IS NOT NULL
    AND lr.pin_hash LIKE '$2%'
    AND lr.pin_hash = crypt(v_pin, lr.pin_hash)
  ORDER BY lr.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.zp_get_reserved_accounts_anon(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_get_reserved_accounts_anon(text, text) TO anon, authenticated, service_role;

-- 8. Verify Email + License Key against SHA-256 license_key_hash in public.licenses
DROP FUNCTION IF EXISTS public.zp_verify_license_by_email_and_key(text, text);

CREATE OR REPLACE FUNCTION public.zp_verify_license_by_email_and_key(
  p_email text,
  p_license_key text
)
RETURNS TABLE (
  license_id uuid,
  owner_email text,
  business_name text,
  plan text,
  billing_period text,
  edition text,
  status text,
  payment_status text,
  amount_paid integer,
  license_key_hint text,
  created_at timestamptz,
  activated_at timestamptz,
  expires_at timestamptz,
  is_currently_valid boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_clean_key text := upper(btrim(coalesce(p_license_key, '')));
  v_key_hash text;
  v_now timestamptz := clock_timestamp();
  v_recent_failures integer := 0;
  v_lic public.licenses%ROWTYPE;
BEGIN
  IF char_length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' THEN
    RAISE EXCEPTION 'Please enter a valid registered email address.' USING ERRCODE = '22023';
  END IF;

  IF v_clean_key = '' OR char_length(v_clean_key) < 12 THEN
    RAISE EXCEPTION 'Please enter a valid license key.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)
  INTO v_recent_failures
  FROM public.license_events e
  WHERE lower(e.actor_email) = v_email
    AND e.event_type = 'license_activation_failed'
    AND e.created_at >= v_now - interval '15 minutes';

  IF v_recent_failures >= 10 THEN
    RAISE EXCEPTION 'Too many failed license verification attempts. Please wait 15 minutes and try again.';
  END IF;

  v_key_hash := encode(digest(v_clean_key, 'sha256'), 'hex');

  SELECT *
  INTO v_lic
  FROM public.licenses l
  WHERE lower(l.owner_email) = v_email
    AND l.license_key_hash = v_key_hash
    AND l.payment_status = 'paid'
  ORDER BY l.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.license_events (actor_email, event_type, event_details)
    VALUES (v_email, 'license_activation_failed', jsonb_build_object('source', 'zp_verify_license_by_email_and_key'));
    RAISE EXCEPTION 'No paid license matches this email address and license key.';
  END IF;

  IF v_lic.status = 'revoked' THEN
    RAISE EXCEPTION 'This license has been revoked.';
  END IF;

  IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= v_now THEN
    IF v_lic.status <> 'expired' THEN
      UPDATE public.licenses
      SET status = 'expired',
          license_status = 'expired',
          updated_at = v_now
      WHERE id = v_lic.id;
    END IF;
    RAISE EXCEPTION 'This license has expired. Please renew to continue.';
  END IF;

  IF v_lic.status = 'pending_activation' THEN
    UPDATE public.licenses
    SET status = 'active',
        license_status = 'active',
        activated_at = coalesce(v_lic.activated_at, v_now),
        updated_at = v_now
    WHERE id = v_lic.id
    RETURNING * INTO v_lic;

    INSERT INTO public.license_events (license_id, actor_email, event_type, event_details)
    VALUES (v_lic.id, v_email, 'license_activated', jsonb_build_object('source', 'email_and_key_verification'));
  END IF;

  RETURN QUERY SELECT
    v_lic.id,
    v_lic.owner_email,
    v_lic.business_name,
    v_lic.plan,
    v_lic.billing_period,
    v_lic.edition,
    v_lic.status,
    v_lic.payment_status,
    v_lic.amount_paid,
    v_lic.license_key_hint,
    v_lic.created_at,
    v_lic.activated_at,
    v_lic.expires_at,
    (v_lic.status = 'active' AND v_lic.payment_status = 'paid' AND (v_lic.expires_at IS NULL OR v_lic.expires_at > v_now));
END;
$$;

REVOKE ALL ON FUNCTION public.zp_verify_license_by_email_and_key(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_verify_license_by_email_and_key(text, text) TO anon, authenticated, service_role;

-- 9. Paid Checkout Sync RPC for anonClient fallback (records license_payments 'paid' + signature & updates reservation 'paid')
DROP FUNCTION IF EXISTS public.zp_record_paid_checkout_anon(uuid, uuid, text, text, text, text, integer, integer, text, jsonb);

CREATE OR REPLACE FUNCTION public.zp_record_paid_checkout_anon(
  p_license_id uuid,
  p_reservation_id uuid,
  p_email text,
  p_razorpay_order_id text,
  p_payment_id text,
  p_razorpay_signature text DEFAULT NULL,
  p_amount_inr integer DEFAULT 0,
  p_amount_paise integer DEFAULT 0,
  p_gateway text DEFAULT 'razorpay',
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_order_id text := nullif(btrim(coalesce(p_razorpay_order_id, '')), '');
  v_payment_id text := btrim(coalesce(p_payment_id, ''));
  v_signature text := nullif(btrim(coalesce(p_razorpay_signature, '')), '');
  v_now timestamptz := clock_timestamp();
  v_lic public.licenses%ROWTYPE;
BEGIN
  IF p_license_id IS NULL OR v_email = '' OR v_payment_id = '' THEN
    RETURN false;
  END IF;

  -- Verify license exists and matches email + paid status before attaching payment details
  SELECT *
  INTO v_lic
  FROM public.licenses l
  WHERE l.id = p_license_id
    AND lower(l.owner_email) = v_email
    AND l.payment_status = 'paid'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.licenses
  SET payment_id = coalesce(payment_id, v_payment_id),
      payment_reference = coalesce(payment_reference, v_payment_id),
      razorpay_order_id = coalesce(razorpay_order_id, v_order_id),
      reservation_id = coalesce(reservation_id, p_reservation_id),
      edition = CASE WHEN p_amount_inr = 1 THEN 'Live Payment Test (₹1)' ELSE edition END,
      amount_paid = CASE WHEN p_amount_inr >= 0 THEN p_amount_inr ELSE amount_paid END,
      amount_paise = CASE WHEN p_amount_paise >= 0 THEN p_amount_paise ELSE amount_paise END,
      metadata = coalesce(metadata, '{}'::jsonb) || coalesce(p_metadata, '{}'::jsonb),
      updated_at = v_now
  WHERE id = v_lic.id;

  IF EXISTS (SELECT 1 FROM public.license_payments lp WHERE lp.payment_id = v_payment_id OR lp.provider_payment_id = v_payment_id) THEN
    UPDATE public.license_payments
    SET license_id = v_lic.id,
        reservation_id = coalesce(reservation_id, p_reservation_id),
        amount_paid = CASE WHEN p_amount_inr >= 0 THEN p_amount_inr ELSE amount_paid END,
        amount_paise = CASE WHEN p_amount_paise >= 0 THEN p_amount_paise ELSE amount_paise END,
        payment_status = 'paid',
        razorpay_order_id = coalesce(razorpay_order_id, v_order_id),
        razorpay_signature = coalesce(v_signature, razorpay_signature),
        provider = coalesce(nullif(btrim(p_gateway), ''), provider),
        provider_payload = coalesce(provider_payload, '{}'::jsonb) || coalesce(p_metadata, '{}'::jsonb),
        verified_at = coalesce(verified_at, v_now),
        updated_at = v_now
    WHERE payment_id = v_payment_id OR provider_payment_id = v_payment_id;
  ELSE
    INSERT INTO public.license_payments (
      order_ref, idempotency_key, provider, provider_order_id, provider_payment_id,
      razorpay_order_id, payment_id, razorpay_signature,
      customer_email, business_name, plan, billing_period,
      amount_paid, amount_paise, currency, payment_status,
      z_pin_hash, license_id, reservation_id, provider_payload, verified_at
    )
    VALUES (
      coalesce(v_order_id, v_payment_id),
      v_payment_id,
      coalesce(nullif(btrim(p_gateway), ''), 'razorpay'),
      v_order_id,
      v_payment_id,
      v_order_id,
      v_payment_id,
      v_signature,
      v_email,
      coalesce(v_lic.business_name, 'Customer'),
      v_lic.plan,
      v_lic.billing_period,
      greatest(coalesce(p_amount_inr, 0), 0),
      greatest(coalesce(p_amount_paise, 0), 0),
      'INR',
      'paid',
      coalesce(v_lic.z_pin_hash, 'reserved_pin'),
      v_lic.id,
      p_reservation_id,
      coalesce(p_metadata, '{}'::jsonb),
      v_now
    );
  END IF;

  IF p_reservation_id IS NOT NULL THEN
    UPDATE public.license_reservation
    SET status = 'paid',
        razorpay_order_id = coalesce(razorpay_order_id, v_order_id),
        converted_license_id = v_lic.id,
        converted_at = coalesce(converted_at, v_now),
        updated_at = v_now
    WHERE id = p_reservation_id;
  ELSIF v_order_id IS NOT NULL THEN
    UPDATE public.license_reservation
    SET status = 'paid',
        converted_license_id = v_lic.id,
        converted_at = coalesce(converted_at, v_now),
        updated_at = v_now
    WHERE razorpay_order_id = v_order_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.license_events e
    WHERE e.license_id = v_lic.id AND e.event_type = 'payment_verified'
  ) THEN
    INSERT INTO public.license_events (
      license_id, reservation_id, actor_email, razorpay_order_id, payment_id, event_type, event_details
    )
    VALUES (
      v_lic.id, p_reservation_id, v_email, v_order_id, v_payment_id,
      'payment_verified',
      jsonb_build_object('amount_paise', p_amount_paise, 'currency', 'INR', 'gateway', coalesce(nullif(btrim(p_gateway), ''), 'razorpay'))
    );
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.zp_record_paid_checkout_anon(uuid, uuid, text, text, text, text, integer, integer, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_record_paid_checkout_anon(uuid, uuid, text, text, text, text, integer, integer, text, jsonb) TO anon, service_role;
