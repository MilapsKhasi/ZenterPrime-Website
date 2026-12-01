-- ZenterPrime Account-Based License Issuance, Renewal, Activation & Retrieval Migration
-- Designed for strict Supabase RLS + public anon key architecture via hardened SECURITY DEFINER RPCs.
-- Zero SUPABASE_SERVICE_ROLE_KEY or external payment gateway secrets required.
-- Adapts existing public.licenses & public.profiles safely (non-destructive, idempotent).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Adapt existing public.licenses table safely without dropping existing data or columns
ALTER TABLE public.licenses
  ALTER COLUMN id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN user_id DROP NOT NULL,
  ALTER COLUMN license_key DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_email text,
  ADD COLUMN IF NOT EXISTS business_name text,
  ADD COLUMN IF NOT EXISTS plan text,
  ADD COLUMN IF NOT EXISTS billing_period text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending_activation',
  ADD COLUMN IF NOT EXISTS license_key_hash text,
  ADD COLUMN IF NOT EXISTS license_key_hint text,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_reference text,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS amount_paid integer,
  ADD COLUMN IF NOT EXISTS z_pin_hash text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Ensure strict domain validation constraints on public.licenses
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licenses_plan_check') THEN
    ALTER TABLE public.licenses
      ADD CONSTRAINT licenses_plan_check
      CHECK (plan IS NULL OR plan IN ('standard', 'professional'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licenses_billing_period_check') THEN
    ALTER TABLE public.licenses
      ADD CONSTRAINT licenses_billing_period_check
      CHECK (billing_period IS NULL OR billing_period IN ('monthly', 'yearly', 'lifetime'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licenses_status_check') THEN
    ALTER TABLE public.licenses
      ADD CONSTRAINT licenses_status_check
      CHECK (status IN ('pending_activation', 'active', 'expired', 'revoked'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licenses_payment_status_check') THEN
    ALTER TABLE public.licenses
      ADD CONSTRAINT licenses_payment_status_check
      CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licenses_amount_paid_check') THEN
    ALTER TABLE public.licenses
      ADD CONSTRAINT licenses_amount_paid_check
      CHECK (amount_paid IS NULL OR amount_paid >= 0);
  END IF;
END $$;

-- Unique indexes only where justified; owner_user_id is intentionally non-unique to support renewals & history
CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_key_hash_unique
  ON public.licenses (license_key_hash)
  WHERE license_key_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_payment_reference_unique
  ON public.licenses (payment_reference)
  WHERE payment_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_idempotency_key_unique
  ON public.licenses (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_licenses_owner_user_id
  ON public.licenses (owner_user_id)
  WHERE owner_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_licenses_owner_email_lower
  ON public.licenses (lower(owner_email))
  WHERE owner_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_licenses_status
  ON public.licenses (status);

-- Automatic updated_at maintenance trigger
CREATE OR REPLACE FUNCTION public.set_licenses_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_licenses_updated_at ON public.licenses;
CREATE TRIGGER trg_licenses_updated_at
  BEFORE UPDATE ON public.licenses
  FOR EACH ROW
  EXECUTE FUNCTION public.set_licenses_updated_at();

-- 2. Lightweight license lifecycle & security audit history (never stores raw keys, passwords, or Z-PINs)
CREATE TABLE IF NOT EXISTS public.license_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id uuid REFERENCES public.licenses(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text,
  event_type text NOT NULL,
  event_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'license_events_event_type_check') THEN
    ALTER TABLE public.license_events DROP CONSTRAINT license_events_event_type_check;
  END IF;

  ALTER TABLE public.license_events
    ADD CONSTRAINT license_events_event_type_check
    CHECK (
      event_type IN (
        'license_issued',
        'license_activated',
        'license_activation_failed',
        'license_renewed',
        'license_expired',
        'license_revoked',
        'zpin_failed'
      )
    );
END $$;

CREATE INDEX IF NOT EXISTS idx_license_events_license_id
  ON public.license_events (license_id);

CREATE INDEX IF NOT EXISTS idx_license_events_actor_rate_limit
  ON public.license_events (actor_user_id, event_type, created_at DESC)
  WHERE actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_license_events_actor_email_rate_limit
  ON public.license_events (lower(actor_email), event_type, created_at DESC)
  WHERE actor_email IS NOT NULL;

-- 3. Row Level Security & Column-Level Hardening
ALTER TABLE public.licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

-- Drop any legacy permissive policies on licensing tables
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('licenses', 'license_events')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, pol.tablename);
  END LOOP;
END $$;

-- Revoke all direct table privileges from anon and authenticated; re-grant minimum SELECT columns to authenticated only
REVOKE ALL ON TABLE public.licenses FROM anon, authenticated;
REVOKE ALL ON TABLE public.license_events FROM anon, authenticated;
REVOKE ALL ON TABLE public.profiles FROM anon;
REVOKE ALL ON TABLE public.users FROM anon;
REVOKE ALL ON TABLE public.customers FROM anon;

-- Never allow anon or authenticated to read legacy plaintext z_pin column
REVOKE SELECT (z_pin) ON TABLE public.profiles FROM anon, authenticated;

-- Authenticated users can only SELECT non-sensitive fields of licenses ALREADY bound to their auth.uid()
GRANT SELECT (
  id,
  owner_user_id,
  owner_email,
  business_name,
  plan,
  billing_period,
  edition,
  status,
  payment_status,
  amount_paid,
  license_key_hint,
  created_at,
  activated_at,
  expires_at,
  updated_at
) ON TABLE public.licenses TO authenticated;

CREATE POLICY "Authenticated users can view own claimed licenses"
  ON public.licenses
  FOR SELECT
  TO authenticated
  USING (owner_user_id = auth.uid());

-- 4. Anon-Callable Direct License Issuance RPC (Step 2 Checkout Confirmation)
-- Generates cryptographic activation key in PostgreSQL, stores only SHA-256 hash + masked hint + bcrypt Z-PIN,
-- enforces authoritative INR pricing, and returns the raw activation key once on creation.
CREATE OR REPLACE FUNCTION public.zp_issue_license_anon(
  p_plan text,
  p_billing_period text,
  p_email text,
  p_business_name text,
  p_z_pin text,
  p_idempotency_key text DEFAULT NULL
)
RETURNS TABLE (
  license_id uuid,
  owner_user_id uuid,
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
  payment_reference text,
  activation_key text,
  already_issued boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_plan text := lower(trim(coalesce(p_plan, '')));
  v_period text := lower(trim(coalesce(p_billing_period, '')));
  v_email text := lower(trim(coalesce(p_email, '')));
  v_business text := trim(coalesce(p_business_name, ''));
  v_pin text := trim(coalesce(p_z_pin, ''));
  v_idem text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_amount integer;
  v_now timestamptz := clock_timestamp();
  v_expires_at timestamptz;
  v_edition text;
  v_existing public.licenses%ROWTYPE;
  v_alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_bytes bytea;
  v_token text := '';
  v_idx integer;
  v_tier_code text;
  v_dur_code text;
  v_raw_key text;
  v_key_hash text;
  v_key_hint text;
  v_pin_hash text;
  v_payment_ref text;
  v_new_id uuid;
  v_attempts integer := 0;
BEGIN
  IF v_plan NOT IN ('standard', 'professional') THEN
    RAISE EXCEPTION 'Selected license plan is invalid.';
  END IF;

  IF v_period NOT IN ('monthly', 'yearly', 'lifetime') THEN
    RAISE EXCEPTION 'Selected billing duration is invalid.';
  END IF;

  IF char_length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Please enter a valid email address.';
  END IF;

  IF char_length(v_business) < 2 OR char_length(v_business) > 140 THEN
    RAISE EXCEPTION 'Business name must be between 2 and 140 characters.';
  END IF;

  IF v_pin !~ '^\d{4,6}$' THEN
    RAISE EXCEPTION 'Security Z-PIN must be 4 to 6 numeric digits.';
  END IF;

  -- Authoritative server-side INR pricing (never trusted from client)
  v_amount := CASE
    WHEN v_plan = 'standard' AND v_period = 'monthly' THEN 499
    WHEN v_plan = 'standard' AND v_period = 'yearly' THEN 4999
    WHEN v_plan = 'standard' AND v_period = 'lifetime' THEN 24999
    WHEN v_plan = 'professional' AND v_period = 'monthly' THEN 999
    WHEN v_plan = 'professional' AND v_period = 'yearly' THEN 9999
    WHEN v_plan = 'professional' AND v_period = 'lifetime' THEN 49999
    ELSE NULL
  END;

  IF v_amount IS NULL THEN
    RAISE EXCEPTION 'Unsupported plan and billing period combination.';
  END IF;

  -- Idempotent guard by session idempotency_key (raw key is never stored in DB, so replays return hint only)
  IF v_idem IS NOT NULL THEN
    SELECT *
    INTO v_existing
    FROM public.licenses l
    WHERE l.idempotency_key = v_idem
    LIMIT 1;

    IF FOUND THEN
      RETURN QUERY SELECT
        v_existing.id,
        v_existing.owner_user_id,
        v_existing.owner_email,
        v_existing.business_name,
        v_existing.plan,
        v_existing.billing_period,
        v_existing.edition,
        v_existing.status,
        v_existing.payment_status,
        v_existing.amount_paid,
        v_existing.license_key_hint,
        v_existing.created_at,
        v_existing.activated_at,
        v_existing.expires_at,
        v_existing.payment_reference,
        NULL::text,
        true;
      RETURN;
    END IF;
  END IF;

  IF v_period = 'lifetime' THEN
    v_expires_at := NULL;
  ELSIF v_period = 'yearly' THEN
    v_expires_at := v_now + interval '1 year';
  ELSE
    v_expires_at := v_now + interval '1 month';
  END IF;

  v_edition := initcap(v_plan) || ' ' || initcap(v_period);
  v_tier_code := CASE WHEN v_plan = 'professional' THEN 'P' ELSE 'S' END;
  v_dur_code := CASE
    WHEN v_period = 'lifetime' THEN 'L'
    WHEN v_period = 'yearly' THEN 'Y'
    ELSE 'M'
  END;

  v_pin_hash := crypt(v_pin, gen_salt('bf', 10));

  LOOP
    v_attempts := v_attempts + 1;
    v_bytes := gen_random_bytes(16);
    v_token := '';
    FOR v_idx IN 0..15 LOOP
      v_token := v_token || substr(v_alphabet, (get_byte(v_bytes, v_idx) & 31) + 1, 1);
    END LOOP;

    v_raw_key := 'ZP74-' || v_tier_code || v_dur_code || '-' ||
                 substr(v_token, 1, 4) || '-' ||
                 substr(v_token, 5, 4) || '-' ||
                 substr(v_token, 9, 4) || '-' ||
                 substr(v_token, 13, 4);

    v_key_hash := encode(digest(v_raw_key, 'sha256'), 'hex');
    v_key_hint := 'ZP74-' || v_tier_code || v_dur_code || '-****-****-****-' || substr(v_token, 13, 4);
    v_payment_ref := 'ZP-CONF-' || upper(encode(gen_random_bytes(6), 'hex'));

    BEGIN
      INSERT INTO public.licenses (
        user_id,
        owner_user_id,
        owner_email,
        business_name,
        license_key,
        license_key_hash,
        license_key_hint,
        idempotency_key,
        edition,
        plan,
        billing_period,
        license_status,
        status,
        amount_paid,
        activated_at,
        expires_at,
        payment_reference,
        payment_status,
        z_pin_hash,
        metadata,
        created_at,
        updated_at
      )
      VALUES (
        NULL,
        NULL,
        v_email,
        v_business,
        NULL,
        v_key_hash,
        v_key_hint,
        v_idem,
        v_edition,
        v_plan,
        v_period,
        'pending_activation',
        'pending_activation',
        v_amount,
        NULL,
        v_expires_at,
        v_payment_ref,
        'paid',
        v_pin_hash,
        jsonb_build_object('issuance_channel', 'website_checkout_rpc'),
        v_now,
        v_now
      )
      RETURNING id INTO v_new_id;

      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        IF v_idem IS NOT NULL THEN
          SELECT *
          INTO v_existing
          FROM public.licenses l
          WHERE l.idempotency_key = v_idem
          LIMIT 1;
          IF FOUND THEN
            RETURN QUERY SELECT
              v_existing.id,
              v_existing.owner_user_id,
              v_existing.owner_email,
              v_existing.business_name,
              v_existing.plan,
              v_existing.billing_period,
              v_existing.edition,
              v_existing.status,
              v_existing.payment_status,
              v_existing.amount_paid,
              v_existing.license_key_hint,
              v_existing.created_at,
              v_existing.activated_at,
              v_existing.expires_at,
              v_existing.payment_reference,
              NULL::text,
              true;
            RETURN;
          END IF;
        END IF;

        IF v_attempts >= 4 THEN
          RAISE EXCEPTION 'Unable to generate a unique license activation key. Please retry.';
        END IF;
    END;
  END LOOP;

  INSERT INTO public.license_events (license_id, actor_email, event_type, event_details)
  VALUES (
    v_new_id,
    v_email,
    'license_issued',
    jsonb_build_object(
      'plan', v_plan,
      'billing_period', v_period,
      'amount_paid', v_amount,
      'payment_reference', v_payment_ref,
      'expires_at', v_expires_at
    )
  );

  RETURN QUERY
  SELECT
    l.id,
    l.owner_user_id,
    l.owner_email,
    l.business_name,
    l.plan,
    l.billing_period,
    l.edition,
    l.status,
    l.payment_status,
    l.amount_paid,
    l.license_key_hint,
    l.created_at,
    l.activated_at,
    l.expires_at,
    l.payment_reference,
    v_raw_key,
    false
  FROM public.licenses l
  WHERE l.id = v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.zp_issue_license_anon(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_issue_license_anon(text, text, text, text, text, text) TO anon, authenticated;

-- 5. Anon-Callable Account License Lookup RPC (Email + Security Z-PIN Verification)
-- Protects against brute force (max 8 Z-PIN failures / 15 min) and NEVER returns raw keys or hashes.
CREATE OR REPLACE FUNCTION public.zp_get_account_licenses_anon(
  p_email text,
  p_z_pin text
)
RETURNS TABLE (
  license_id uuid,
  owner_user_id uuid,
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
  v_email text := lower(trim(coalesce(p_email, '')));
  v_pin text := trim(coalesce(p_z_pin, ''));
  v_now timestamptz := clock_timestamp();
  v_recent_failures integer := 0;
  v_matched_count integer := 0;
  v_expired_rec record;
BEGIN
  IF char_length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Please enter a valid registered email address.';
  END IF;

  IF v_pin !~ '^\d{4,6}$' THEN
    RAISE EXCEPTION 'Security Z-PIN must be 4 to 6 numeric digits.';
  END IF;

  -- Sliding 15-minute brute-force guard for Security Z-PIN checks
  SELECT count(*)
  INTO v_recent_failures
  FROM public.license_events e
  WHERE lower(e.actor_email) = v_email
    AND e.event_type = 'zpin_failed'
    AND e.created_at >= v_now - interval '15 minutes';

  IF v_recent_failures >= 8 THEN
    RAISE EXCEPTION 'Too many failed Security Z-PIN attempts. Please wait 15 minutes and try again.';
  END IF;

  -- Verify at least one paid license matches both email and bcrypt Security Z-PIN
  SELECT count(*)
  INTO v_matched_count
  FROM public.licenses l
  WHERE lower(l.owner_email) = v_email
    AND l.payment_status = 'paid'
    AND l.z_pin_hash IS NOT NULL
    AND l.z_pin_hash = crypt(v_pin, l.z_pin_hash);

  IF v_matched_count = 0 THEN
    INSERT INTO public.license_events (actor_email, event_type, event_details)
    VALUES (v_email, 'zpin_failed', jsonb_build_object('source', 'zp_get_account_licenses_anon'));
    RAISE EXCEPTION 'Invalid email address or Security Z-PIN.';
  END IF;

  -- Synchronize any elapsed active licenses for this verified email
  FOR v_expired_rec IN
    UPDATE public.licenses l
    SET status = 'expired',
        license_status = 'expired',
        updated_at = v_now
    WHERE lower(l.owner_email) = v_email
      AND l.status = 'active'
      AND l.expires_at IS NOT NULL
      AND l.expires_at <= v_now
    RETURNING l.id, l.owner_user_id, l.owner_email, l.expires_at
  LOOP
    INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
    VALUES (
      v_expired_rec.id,
      v_expired_rec.owner_user_id,
      v_expired_rec.owner_email,
      'license_expired',
      jsonb_build_object('expired_at', v_expired_rec.expires_at)
    );
  END LOOP;

  RETURN QUERY
  SELECT
    l.id,
    l.owner_user_id,
    l.owner_email,
    l.business_name,
    l.plan,
    l.billing_period,
    l.edition,
    CASE
      WHEN l.expires_at IS NOT NULL AND l.expires_at <= v_now AND l.status <> 'revoked' THEN 'expired'
      ELSE l.status
    END AS status,
    l.payment_status,
    l.amount_paid,
    l.license_key_hint,
    l.created_at,
    l.activated_at,
    l.expires_at,
    (
      l.status = 'active'
      AND l.payment_status = 'paid'
      AND (l.expires_at IS NULL OR l.expires_at > v_now)
    ) AS is_currently_valid
  FROM public.licenses l
  WHERE lower(l.owner_email) = v_email
    AND l.payment_status = 'paid'
    AND l.z_pin_hash IS NOT NULL
    AND l.z_pin_hash = crypt(v_pin, l.z_pin_hash)
  ORDER BY l.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.zp_get_account_licenses_anon(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_get_account_licenses_anon(text, text) TO anon, authenticated;

-- 6. Anon-Callable Recurring Subscription Renewal RPC (Monthly / Yearly plans)
CREATE OR REPLACE FUNCTION public.zp_renew_license_anon(
  p_email text,
  p_z_pin text,
  p_license_id uuid
)
RETURNS TABLE (
  license_id uuid,
  owner_user_id uuid,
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
  payment_reference text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(coalesce(p_email, '')));
  v_pin text := trim(coalesce(p_z_pin, ''));
  v_now timestamptz := clock_timestamp();
  v_recent_failures integer := 0;
  v_lic public.licenses%ROWTYPE;
  v_amount integer;
  v_new_expires timestamptz;
  v_renewal_ref text;
BEGIN
  IF char_length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Please enter a valid registered email address.';
  END IF;

  IF v_pin !~ '^\d{4,6}$' THEN
    RAISE EXCEPTION 'Security Z-PIN must be 4 to 6 numeric digits.';
  END IF;

  IF p_license_id IS NULL THEN
    RAISE EXCEPTION 'License identifier is required for renewal.';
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

  SELECT *
  INTO v_lic
  FROM public.licenses l
  WHERE l.id = p_license_id
  FOR UPDATE;

  IF NOT FOUND OR lower(coalesce(v_lic.owner_email, '')) <> v_email THEN
    INSERT INTO public.license_events (actor_email, event_type, event_details)
    VALUES (v_email, 'zpin_failed', jsonb_build_object('source', 'zp_renew_license_anon', 'license_id', p_license_id));
    RAISE EXCEPTION 'Matching license not found for this email account.';
  END IF;

  IF v_lic.z_pin_hash IS NULL OR v_lic.z_pin_hash <> crypt(v_pin, v_lic.z_pin_hash) THEN
    INSERT INTO public.license_events (license_id, actor_email, event_type, event_details)
    VALUES (v_lic.id, v_email, 'zpin_failed', jsonb_build_object('source', 'zp_renew_license_anon'));
    RAISE EXCEPTION 'Invalid email address or Security Z-PIN.';
  END IF;

  IF v_lic.status = 'revoked' THEN
    RAISE EXCEPTION 'Revoked licenses cannot be renewed.';
  END IF;

  IF v_lic.billing_period = 'lifetime' THEN
    RAISE EXCEPTION 'Lifetime licenses do not require renewal.';
  END IF;

  v_amount := CASE
    WHEN v_lic.plan = 'standard' AND v_lic.billing_period = 'monthly' THEN 499
    WHEN v_lic.plan = 'standard' AND v_lic.billing_period = 'yearly' THEN 4999
    WHEN v_lic.plan = 'professional' AND v_lic.billing_period = 'monthly' THEN 999
    WHEN v_lic.plan = 'professional' AND v_lic.billing_period = 'yearly' THEN 9999
    ELSE NULL
  END;

  IF v_amount IS NULL THEN
    RAISE EXCEPTION 'Unable to resolve renewal pricing for this license.';
  END IF;

  IF v_lic.billing_period = 'yearly' THEN
    v_new_expires := greatest(coalesce(v_lic.expires_at, v_now), v_now) + interval '1 year';
  ELSE
    v_new_expires := greatest(coalesce(v_lic.expires_at, v_now), v_now) + interval '1 month';
  END IF;

  v_renewal_ref := 'ZP-REN-' || upper(encode(gen_random_bytes(6), 'hex'));

  UPDATE public.licenses
  SET expires_at = v_new_expires,
      status = CASE
        WHEN owner_user_id IS NOT NULL THEN 'active'
        ELSE 'pending_activation'
      END,
      license_status = CASE
        WHEN owner_user_id IS NOT NULL THEN 'active'
        ELSE 'pending_activation'
      END,
      payment_status = 'paid',
      amount_paid = v_amount,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'last_renewal_ref', v_renewal_ref,
        'last_renewed_at', v_now
      ),
      updated_at = v_now
  WHERE id = v_lic.id
  RETURNING * INTO v_lic;

  INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
  VALUES (
    v_lic.id,
    v_lic.owner_user_id,
    v_email,
    'license_renewed',
    jsonb_build_object(
      'renewal_reference', v_renewal_ref,
      'new_expires_at', v_new_expires,
      'amount_paid', v_amount
    )
  );

  RETURN QUERY SELECT
    v_lic.id,
    v_lic.owner_user_id,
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
    v_renewal_ref;
END;
$$;

REVOKE ALL ON FUNCTION public.zp_renew_license_anon(text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zp_renew_license_anon(text, text, uuid) TO anon, authenticated;

-- 7. Internal Atomic License Claiming Helper (initial ERP activation)
CREATE OR REPLACE FUNCTION public._claim_license_atomic(
  p_user_id uuid,
  p_user_email text,
  p_license_key text
)
RETURNS TABLE (
  license_id uuid,
  owner_user_id uuid,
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
  already_activated boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(coalesce(p_user_email, '')));
  v_clean_key text := upper(trim(coalesce(p_license_key, '')));
  v_key_hash text;
  v_recent_failures integer := 0;
  v_lic public.licenses%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_email_confirmed timestamptz;
BEGIN
  IF p_user_id IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'Authentication required to activate a license.';
  END IF;

  -- Confirm account exists in auth.users and email is verified
  SELECT email_confirmed_at
  INTO v_email_confirmed
  FROM auth.users
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated account record not found.';
  END IF;

  IF v_email_confirmed IS NULL THEN
    RAISE EXCEPTION 'Please verify your account email address before activating a license.';
  END IF;

  IF v_clean_key = '' OR char_length(v_clean_key) < 12 THEN
    RAISE EXCEPTION 'Please enter a valid license activation key.';
  END IF;

  -- Brute-force protection: max 10 failed activation attempts per account in 15 minutes
  SELECT count(*)
  INTO v_recent_failures
  FROM public.license_events e
  WHERE e.actor_user_id = p_user_id
    AND e.event_type = 'license_activation_failed'
    AND e.created_at >= v_now - interval '15 minutes';

  IF v_recent_failures >= 10 THEN
    RAISE EXCEPTION 'Too many failed activation attempts. Please wait 15 minutes and try again.';
  END IF;

  v_key_hash := encode(digest(v_clean_key, 'sha256'), 'hex');

  -- Lock matching license row atomically to prevent concurrent claim races
  SELECT *
  INTO v_lic
  FROM public.licenses l
  WHERE l.license_key_hash = v_key_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.license_events (actor_user_id, actor_email, event_type, event_details)
    VALUES (p_user_id, v_email, 'license_activation_failed', jsonb_build_object('reason', 'invalid_key'));
    RAISE EXCEPTION 'Invalid license activation key.';
  END IF;

  IF v_lic.payment_status <> 'paid' THEN
    INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
    VALUES (v_lic.id, p_user_id, v_email, 'license_activation_failed', jsonb_build_object('reason', 'unverified_payment'));
    RAISE EXCEPTION 'Payment for this license has not been verified.';
  END IF;

  IF v_lic.status = 'revoked' THEN
    INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
    VALUES (v_lic.id, p_user_id, v_email, 'license_activation_failed', jsonb_build_object('reason', 'revoked'));
    RAISE EXCEPTION 'This license has been revoked.';
  END IF;

  IF v_lic.owner_user_id IS NOT NULL AND v_lic.owner_user_id <> p_user_id THEN
    INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
    VALUES (v_lic.id, p_user_id, v_email, 'license_activation_failed', jsonb_build_object('reason', 'already_claimed'));
    RAISE EXCEPTION 'This activation key has already been claimed by another account.';
  END IF;

  -- Enforce email ownership verification before first claim (owner_user_id IS NULL)
  IF v_lic.owner_user_id IS NULL THEN
    IF v_lic.owner_email IS NULL OR lower(v_lic.owner_email) <> v_email THEN
      INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
      VALUES (v_lic.id, p_user_id, v_email, 'license_activation_failed', jsonb_build_object('reason', 'email_mismatch'));
      RAISE EXCEPTION 'This activation key belongs to a different email account.';
    END IF;
  END IF;

  IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= v_now THEN
    IF v_lic.status <> 'expired' THEN
      UPDATE public.licenses
      SET status = 'expired',
          license_status = 'expired',
          updated_at = v_now
      WHERE id = v_lic.id;

      INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
      VALUES (v_lic.id, p_user_id, v_email, 'license_expired', jsonb_build_object('expired_at', v_lic.expires_at));
    END IF;
    RAISE EXCEPTION 'This license has expired. Please renew before activating.';
  END IF;

  -- Idempotent return if this same authenticated account already claimed this active license
  IF v_lic.owner_user_id = p_user_id AND v_lic.status = 'active' THEN
    RETURN QUERY SELECT
      v_lic.id,
      v_lic.owner_user_id,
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
      true;
    RETURN;
  END IF;

  -- Atomic ownership binding to auth.users.id
  UPDATE public.licenses
  SET owner_user_id = p_user_id,
      user_id = p_user_id,
      status = 'active',
      license_status = 'active',
      activated_at = coalesce(v_lic.activated_at, v_now),
      updated_at = v_now
  WHERE id = v_lic.id
  RETURNING * INTO v_lic;

  INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
  VALUES (
    v_lic.id,
    p_user_id,
    v_email,
    'license_activated',
    jsonb_build_object(
      'owner_user_id', p_user_id,
      'activated_at', v_lic.activated_at
    )
  );

  RETURN QUERY SELECT
    v_lic.id,
    v_lic.owner_user_id,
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
    false;
END;
$$;

REVOKE ALL ON FUNCTION public._claim_license_atomic(uuid, text, text) FROM PUBLIC;

-- 8. Authenticated Account RPC for Initial Activation (ZenterPrime ERP / Web Client)
CREATE OR REPLACE FUNCTION public.activate_license_with_key(p_license_key text)
RETURNS TABLE (
  license_id uuid,
  owner_user_id uuid,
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
  already_activated boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
BEGIN
  RETURN QUERY
  SELECT * FROM public._claim_license_atomic(v_uid, v_email, p_license_key);
END;
$$;

REVOKE ALL ON FUNCTION public.activate_license_with_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_license_with_key(text) TO authenticated;

-- 9. Internal Automatic Login License Retrieval Helper (authoritative owner_user_id ONLY)
CREATE OR REPLACE FUNCTION public._fetch_licenses_for_owner_uuid(p_user_id uuid)
RETURNS TABLE (
  license_id uuid,
  owner_user_id uuid,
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
  v_now timestamptz := clock_timestamp();
  v_expired_rec record;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- Synchronize any active licenses for this account whose validity window has elapsed
  FOR v_expired_rec IN
    UPDATE public.licenses l
    SET status = 'expired',
        license_status = 'expired',
        updated_at = v_now
    WHERE l.owner_user_id = p_user_id
      AND l.status = 'active'
      AND l.expires_at IS NOT NULL
      AND l.expires_at <= v_now
    RETURNING l.id, l.owner_email, l.expires_at
  LOOP
    INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
    VALUES (
      v_expired_rec.id,
      p_user_id,
      v_expired_rec.owner_email,
      'license_expired',
      jsonb_build_object('expired_at', v_expired_rec.expires_at)
    );
  END LOOP;

  RETURN QUERY
  SELECT
    l.id,
    l.owner_user_id,
    l.owner_email,
    l.business_name,
    l.plan,
    l.billing_period,
    l.edition,
    l.status,
    l.payment_status,
    l.amount_paid,
    l.license_key_hint,
    l.created_at,
    l.activated_at,
    l.expires_at,
    (
      l.status = 'active'
      AND l.payment_status = 'paid'
      AND (l.expires_at IS NULL OR l.expires_at > v_now)
    ) AS is_currently_valid
  FROM public.licenses l
  WHERE l.owner_user_id = p_user_id
  ORDER BY
    (
      l.status = 'active'
      AND l.payment_status = 'paid'
      AND (l.expires_at IS NULL OR l.expires_at > v_now)
    ) DESC,
    (l.expires_at IS NULL) DESC,
    l.expires_at DESC NULLS FIRST,
    l.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public._fetch_licenses_for_owner_uuid(uuid) FROM PUBLIC;

-- 10. Subsequent Login Automatic Retrieval RPC (authenticated account ONLY)
CREATE OR REPLACE FUNCTION public.get_my_account_licenses()
RETURNS TABLE (
  license_id uuid,
  owner_user_id uuid,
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
BEGIN
  RETURN QUERY
  SELECT * FROM public._fetch_licenses_for_owner_uuid(auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_account_licenses() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_account_licenses() TO authenticated;

-- 11. Administrative License Revocation Helper (SQL / postgres only; never callable from browser)
CREATE OR REPLACE FUNCTION public.revoke_license(
  p_license_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_lic public.licenses%ROWTYPE;
BEGIN
  UPDATE public.licenses
  SET status = 'revoked',
      license_status = 'revoked',
      updated_at = clock_timestamp()
  WHERE id = p_license_id
  RETURNING * INTO v_lic;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.license_events (license_id, actor_user_id, actor_email, event_type, event_details)
  VALUES (
    v_lic.id,
    v_lic.owner_user_id,
    v_lic.owner_email,
    'license_revoked',
    jsonb_build_object('reason', coalesce(nullif(trim(p_reason), ''), 'administrative_revocation'))
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_license(uuid, text) FROM PUBLIC;
