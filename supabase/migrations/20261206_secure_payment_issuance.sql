-- ZenterPrime Secure Payment Verification & Atomic License Issuance Migration
-- Aligns license_reservation, license_payments, licenses, and license_events.
-- Locks down direct table/RPC access and enforces 1-payment -> 1-license idempotency.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. public.license_reservation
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
      AND (pg_get_constraintdef(oid) ILIKE '%status%' OR conname = 'license_reservation_amount_check')
  LOOP
    EXECUTE format('ALTER TABLE public.license_reservation DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.license_reservation
    ADD CONSTRAINT license_reservation_status_check
    CHECK (status IN ('reserved', 'pending_payment', 'converted', 'paid', 'failed', 'cancelled', 'expired'));

  ALTER TABLE public.license_reservation
    ADD CONSTRAINT license_reservation_amount_check
    CHECK (expected_amount_paise IS NULL OR expected_amount_paise >= 0);
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_license_reservation_order_id_unique
  ON public.license_reservation (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_license_reservation_email_lower
  ON public.license_reservation (lower(email));

CREATE OR REPLACE FUNCTION public.set_license_reservation_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_license_reservation_updated_at ON public.license_reservation;
CREATE TRIGGER trg_license_reservation_updated_at
  BEFORE UPDATE ON public.license_reservation
  FOR EACH ROW
  EXECUTE FUNCTION public.set_license_reservation_updated_at();

-- 2. public.license_payments, public.licenses, public.license_events
ALTER TABLE public.license_payments
  ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES public.license_reservation(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS razorpay_order_id text,
  ADD COLUMN IF NOT EXISTS payment_id text,
  ADD COLUMN IF NOT EXISTS amount_paise integer,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS failure_reason text;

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
    CHECK (payment_status IN ('succeeded', 'failed', 'refunded', 'paid', 'pending'));

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'license_payments_amount_paise_check') THEN
    ALTER TABLE public.license_payments
      ADD CONSTRAINT license_payments_amount_paise_check
      CHECK (amount_paise IS NULL OR amount_paise >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'license_payments_payment_id_unique') THEN
    ALTER TABLE public.license_payments
      ADD CONSTRAINT license_payments_payment_id_unique UNIQUE (payment_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_license_payments_order_id
  ON public.license_payments (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

ALTER TABLE public.licenses
  ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES public.license_reservation(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS razorpay_order_id text,
  ADD COLUMN IF NOT EXISTS payment_id text,
  ADD COLUMN IF NOT EXISTS amount_paise integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licenses_payment_id_unique') THEN
    ALTER TABLE public.licenses
      ADD CONSTRAINT licenses_payment_id_unique UNIQUE (payment_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licenses_amount_paise_check') THEN
    ALTER TABLE public.licenses
      ADD CONSTRAINT licenses_amount_paise_check
      CHECK (amount_paise IS NULL OR amount_paise >= 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_razorpay_order_id_unique
  ON public.licenses (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'license_reservation_converted_license_fk') THEN
    ALTER TABLE public.license_reservation
      ADD CONSTRAINT license_reservation_converted_license_fk
      FOREIGN KEY (converted_license_id) REFERENCES public.licenses(id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE public.license_events
  ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES public.license_reservation(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS razorpay_order_id text,
  ADD COLUMN IF NOT EXISTS payment_id text;

DO $$
BEGIN
  ALTER TABLE public.license_events
    DROP CONSTRAINT IF EXISTS license_events_event_type_check;

  ALTER TABLE public.license_events
    ADD CONSTRAINT license_events_event_type_check
    CHECK (
      event_type IN (
        'order_created',
        'payment_verified',
        'payment_failed',
        'license_issued',
        'reservation_converted',
        'license_activated',
        'license_activation_failed',
        'license_renewed',
        'license_expired',
        'license_revoked',
        'zpin_failed'
      )
    );
END $$;

CREATE INDEX IF NOT EXISTS idx_license_events_order_id
  ON public.license_events (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.prevent_license_events_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'license_events is append-only; updates and deletes are forbidden.';
END;
$$;

DROP TRIGGER IF EXISTS trg_license_events_immutable ON public.license_events;
CREATE TRIGGER trg_license_events_immutable
  BEFORE UPDATE OR DELETE ON public.license_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_license_events_mutation();

-- 3. Reservation + Order Creation Function (service_role only)
CREATE OR REPLACE FUNCTION public.zp_create_order_reservation(
  p_email text,
  p_business_name text,
  p_raw_pin text,
  p_plan text,
  p_razorpay_order_id text,
  p_expected_amount_paise integer,
  p_currency text DEFAULT 'INR',
  p_reservation_id uuid DEFAULT NULL
)
RETURNS TABLE (
  reservation_id uuid,
  email text,
  business_name text,
  plan text,
  razorpay_order_id text,
  expected_amount_paise integer,
  status text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_business text := btrim(regexp_replace(coalesce(p_business_name, ''), '[[:cntrl:]]', '', 'g'));
  v_pin text := btrim(coalesce(p_raw_pin, ''));
  v_plan text := upper(btrim(coalesce(p_plan, '')));
  v_order_id text := btrim(coalesce(p_razorpay_order_id, ''));
  v_currency text := upper(btrim(coalesce(p_currency, 'INR')));
  v_pin_hash text;
  v_res public.license_reservation%ROWTYPE;
BEGIN
  IF char_length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' THEN
    RAISE EXCEPTION 'Invalid email address.' USING ERRCODE = '22023';
  END IF;

  IF char_length(v_business) < 2 OR char_length(v_business) > 140 THEN
    RAISE EXCEPTION 'Business name must be between 2 and 140 characters.' USING ERRCODE = '22023';
  END IF;

  IF v_pin !~ '^\d{4,6}$' THEN
    RAISE EXCEPTION 'Security Z-PIN must be 4 to 6 numeric digits.' USING ERRCODE = '22023';
  END IF;

  IF v_plan NOT IN (
    'STANDARD_MONTHLY', 'STANDARD_YEARLY', 'STANDARD_LIFETIME',
    'PROFESSIONAL_MONTHLY', 'PROFESSIONAL_YEARLY', 'PROFESSIONAL_LIFETIME'
  ) THEN
    RAISE EXCEPTION 'Invalid license plan.' USING ERRCODE = '22023';
  END IF;

  IF v_order_id = '' THEN
    RAISE EXCEPTION 'Order ID is required.' USING ERRCODE = '22023';
  END IF;

  IF p_expected_amount_paise IS NULL OR p_expected_amount_paise < 0 THEN
    RAISE EXCEPTION 'Invalid expected amount.' USING ERRCODE = '22023';
  END IF;

  v_pin_hash := crypt(v_pin, gen_salt('bf', 10));

  IF p_reservation_id IS NOT NULL THEN
    UPDATE public.license_reservation lr
    SET email = v_email,
        business_name = v_business,
        pin_hash = v_pin_hash,
        plan = v_plan,
        razorpay_order_id = v_order_id,
        expected_amount_paise = p_expected_amount_paise,
        currency = v_currency,
        status = 'pending_payment',
        updated_at = clock_timestamp()
    WHERE lr.id = p_reservation_id
      AND lr.status IN ('reserved', 'pending_payment', 'failed')
    RETURNING * INTO v_res;
  END IF;

  IF v_res.id IS NULL THEN
    INSERT INTO public.license_reservation (
      email, business_name, pin_hash, plan, status,
      razorpay_order_id, expected_amount_paise, currency
    )
    VALUES (
      v_email, v_business, v_pin_hash, v_plan, 'pending_payment',
      v_order_id, p_expected_amount_paise, v_currency
    )
    RETURNING * INTO v_res;
  END IF;

  INSERT INTO public.license_events (
    reservation_id, actor_email, razorpay_order_id, event_type, event_details
  )
  VALUES (
    v_res.id,
    v_email,
    v_order_id,
    'order_created',
    jsonb_build_object(
      'plan', v_plan,
      'expected_amount_paise', p_expected_amount_paise,
      'currency', v_currency
    )
  );

  RETURN QUERY SELECT
    v_res.id, v_res.email, v_res.business_name, v_res.plan,
    v_res.razorpay_order_id, v_res.expected_amount_paise, v_res.status, v_res.created_at;
END;
$$;

-- 4A. Single Atomic Transaction for License Issuance (service_role only)
CREATE OR REPLACE FUNCTION public.zp_issue_license_atomic(
  p_razorpay_order_id text,
  p_payment_id text,
  p_amount_paise integer,
  p_currency text,
  p_license_key_hash text,
  p_license_key_hint text,
  p_gateway text DEFAULT 'razorpay',
  p_coupon_code text DEFAULT NULL,
  p_payment_metadata jsonb DEFAULT '{}'::jsonb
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
    WHEN v_res.plan LIKE 'PROFESSIONAL_%' THEN 'professional'
    WHEN v_res.plan LIKE 'STANDARD_%' THEN 'standard'
    ELSE NULL
  END;
  v_period := CASE
    WHEN v_res.plan LIKE '%_MONTHLY' THEN 'monthly'
    WHEN v_res.plan LIKE '%_YEARLY' THEN 'yearly'
    WHEN v_res.plan LIKE '%_LIFETIME' THEN 'lifetime'
    ELSE NULL
  END;

  IF v_tier IS NULL OR v_period IS NULL THEN
    RAISE EXCEPTION 'Reservation contains unsupported plan: %.', v_res.plan USING ERRCODE = '22023';
  END IF;

  IF v_coupon IS NOT NULL THEN
    IF v_period = 'lifetime' THEN
      RAISE EXCEPTION 'Coupons are not valid on lifetime plans.' USING ERRCODE = '22023';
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

  v_edition := initcap(v_tier) || ' ' || initcap(v_period);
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
    license_id, reservation_id, email, amount_inr, amount_paise, currency,
    payment_status, payment_id, payment_reference, razorpay_order_id, gateway, metadata
  )
  VALUES (
    v_new_license.id, v_res.id, lower(v_res.email), v_amount_inr, p_amount_paise, v_currency,
    'succeeded', v_payment_id, v_payment_id, v_order_id, p_gateway,
    coalesce(p_payment_metadata, '{}'::jsonb)
  );

  UPDATE public.license_reservation
  SET status = 'converted',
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

-- 4B. Record Failed Payment (no license created, keeps reservation pending for retry)
CREATE OR REPLACE FUNCTION public.zp_record_failed_payment(
  p_razorpay_order_id text,
  p_payment_id text DEFAULT NULL,
  p_reason text DEFAULT 'Payment failed',
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id text := btrim(coalesce(p_razorpay_order_id, ''));
  v_payment_id text := nullif(btrim(coalesce(p_payment_id, '')), '');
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

  IF v_res.status IN ('converted', 'paid') THEN
    RETURN;
  END IF;

  v_amount_paise := coalesce(v_res.expected_amount_paise, 0);

  INSERT INTO public.license_payments (
    license_id, reservation_id, email, amount_inr, amount_paise, currency,
    payment_status, payment_id, payment_reference, razorpay_order_id, gateway,
    failure_reason, metadata
  )
  VALUES (
    NULL, v_res.id, lower(v_res.email), round(v_amount_paise / 100.0)::integer,
    v_amount_paise, coalesce(v_res.currency, 'INR'),
    'failed', v_payment_id, v_payment_id, v_order_id, 'razorpay',
    v_reason, coalesce(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (payment_id) DO NOTHING;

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

-- 5. RLS Policies & Function Privilege Lockdown
ALTER TABLE public.license_reservation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.license_reservation FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.license_payments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.license_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.licenses FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('license_reservation', 'license_payments', 'license_events')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, pol.tablename);
  END LOOP;
END $$;

GRANT SELECT (
  id, owner_user_id, owner_email, business_name, plan, billing_period,
  edition, status, payment_status, amount_paid, license_key_hint,
  created_at, activated_at, expires_at, updated_at
) ON TABLE public.licenses TO authenticated;

REVOKE ALL ON FUNCTION public.zp_issue_license_anon(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_license_purchase_step1(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_license_purchase_step1(text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.zp_create_order_reservation(text, text, text, text, text, integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zp_create_order_reservation(text, text, text, text, text, integer, text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.zp_issue_license_atomic(text, text, integer, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zp_issue_license_atomic(text, text, integer, text, text, text, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.zp_record_failed_payment(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zp_record_failed_payment(text, text, text, jsonb) TO service_role;
