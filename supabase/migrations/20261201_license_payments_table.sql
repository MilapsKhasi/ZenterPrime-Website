-- ZenterPrime License Payments Tracking Table Migration
-- Implements secure, audited payment record tracking for verified purchases and renewals.
-- Keeps RLS enabled with zero unrestricted table access.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.license_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id uuid REFERENCES public.licenses(id) ON DELETE SET NULL,
  email text NOT NULL,
  amount_inr integer NOT NULL CHECK (amount_inr >= 0),
  payment_status text NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded')),
  payment_reference text UNIQUE,
  gateway text NOT NULL DEFAULT 'direct_checkout',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_license_payments_email_lower
  ON public.license_payments (lower(email));

CREATE INDEX IF NOT EXISTS idx_license_payments_license_id
  ON public.license_payments (license_id);

CREATE INDEX IF NOT EXISTS idx_license_payments_status
  ON public.license_payments (payment_status);

-- Automatic updated_at maintenance trigger
CREATE OR REPLACE FUNCTION public.set_license_payments_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_license_payments_updated_at ON public.license_payments;
CREATE TRIGGER trg_license_payments_updated_at
  BEFORE UPDATE ON public.license_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_license_payments_updated_at();

-- Row Level Security & Hardening
ALTER TABLE public.license_payments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.license_payments FROM PUBLIC, anon, authenticated;
