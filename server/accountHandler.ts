import crypto from 'node:crypto';
import argon2 from 'argon2';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AccountHandlerResult {
  statusCode: number;
  body: Record<string, unknown>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ZPIN_REGEX = /^\d{4,6}$/;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 30;
const rateLimitMap = new Map<string, number[]>();

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://blbaolnlzohguwqiyflg.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJsYmFvbG5sem9oZ3V3cWl5ZmxnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgxMjY2ODgsImV4cCI6MjA4MzcwMjY4OH0.nGCG_M3-m2hNnP8Nu0aftZ1Ug0OheU5GmbGNr-Iwxxg';

let cachedAnonClient: { url: string; key: string; client: SupabaseClient } | null = null;
let cachedServiceClient: { url: string; key: string; client: SupabaseClient } | null = null;

function cleanEnvValue(value: string | undefined): string {
  return (value || '').trim().replace(/^["']|["']$/g, '');
}

function decodeJwtRole(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      role?: unknown;
    };
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

function normalizeJwtKey(rawKey: string, url: string): string {
  const cleaned = cleanEnvValue(rawKey);
  const jwtMatches = cleaned.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g);
  if (!jwtMatches || jwtMatches.length === 0) return cleaned;
  if (jwtMatches.length === 1) return jwtMatches[0];
  const refMatch = url.match(/^https?:\/\/([a-z0-9-]+)\.supabase\.co/i);
  const targetRef = refMatch?.[1]?.toLowerCase();
  if (targetRef) {
    for (const token of jwtMatches) {
      try {
        const payload = JSON.parse(
          Buffer.from(token.split('.')[1], 'base64url').toString('utf8')
        ) as { ref?: unknown };
        if (typeof payload.ref === 'string' && payload.ref.toLowerCase() === targetRef) {
          return token;
        }
      } catch {
        // Ignore malformed token segment
      }
    }
  }
  return jwtMatches[0];
}

function resolveSupabaseUrl(): string {
  const rawUrl = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    DEFAULT_PUBLIC_SUPABASE_URL
  ).trim();
  return rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
}

function getAnonClient(): SupabaseClient | null {
  const url = resolveSupabaseUrl();
  const rawKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    DEFAULT_PUBLIC_SUPABASE_ANON_KEY
  ).trim();
  const key = normalizeJwtKey(rawKey, url);
  if (!url || !key || decodeJwtRole(key) === 'service_role') {
    return null;
  }
  if (cachedAnonClient && cachedAnonClient.url === url && cachedAnonClient.key === key) {
    return cachedAnonClient.client;
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  cachedAnonClient = { url, key, client };
  return client;
}

function getServiceClient(): SupabaseClient | null {
  const url = resolveSupabaseUrl();
  const rawKey = cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!url || !rawKey) return null;
  const key = normalizeJwtKey(rawKey, url);
  if (decodeJwtRole(key) !== 'service_role') return null;
  if (cachedServiceClient && cachedServiceClient.url === url && cachedServiceClient.key === key) {
    return cachedServiceClient.client;
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  cachedServiceClient = { url, key, client };
  return client;
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  for (const [entryIp, timestamps] of rateLimitMap.entries()) {
    const active = timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (active.length === 0) rateLimitMap.delete(entryIp);
    else rateLimitMap.set(entryIp, active);
  }
  const key = ip || 'unknown';
  const current = rateLimitMap.get(key) || [];
  if (current.length >= MAX_REQUESTS_PER_WINDOW) return true;
  current.push(now);
  rateLimitMap.set(key, current);
  return false;
}

function formatPlanDisplayName(planCode: string): string {
  const upper = planCode.trim().toUpperCase();
  const labels: Record<string, string> = {
    STANDARD_MONTHLY: 'Standard Monthly',
    STANDARD_YEARLY: 'Standard Yearly',
    STANDARD_LIFETIME: 'Standard Lifetime',
    PROFESSIONAL_MONTHLY: 'Professional Monthly',
    PROFESSIONAL_YEARLY: 'Professional Yearly',
    PROFESSIONAL_LIFETIME: 'Professional Lifetime',
  };
  return labels[upper] || planCode;
}

/**
 * POST /api/account/login
 * Logs a customer into their account using email + Security Z-PIN.
 * Returns both paid licenses AND any pending 'reserved' reservations so users whose payment failed
 * can log in and complete payment.
 */
export async function processAccountLogin(
  rawBody: unknown,
  clientIp: string
): Promise<AccountHandlerResult> {
  if (isRateLimited(clientIp)) {
    return {
      statusCode: 429,
      body: { error: 'Too many login attempts. Please wait a few minutes and try again.' },
    };
  }

  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
    email?: unknown;
    zPin?: unknown;
  };

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const zPin = typeof body.zPin === 'string' ? body.zPin.trim() : '';

  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { statusCode: 400, body: { error: 'Please enter a valid registered email address.' } };
  }
  if (!ZPIN_REGEX.test(zPin)) {
    return { statusCode: 400, body: { error: 'Security Z-PIN must be 4 to 6 numeric digits.' } };
  }

  const anonClient = getAnonClient();
  const serviceClient = getServiceClient();
  const rpcClient = serviceClient || anonClient;

  if (!rpcClient) {
    return { statusCode: 500, body: { error: 'Supabase configuration is missing on the server.' } };
  }

  const licenses: Array<Record<string, unknown>> = [];
  const pendingReservations: Array<Record<string, unknown>> = [];
  const seenLicenseIds = new Set<string>();
  const seenReservationIds = new Set<string>();

  // 1. Check paid licenses via hardened pgcrypto RPC
  const licRes = await rpcClient.rpc('zp_get_account_licenses_anon', {
    p_email: email,
    p_z_pin: zPin,
  });

  if (Array.isArray(licRes.data)) {
    for (const row of licRes.data as Array<{
      license_id: string;
      owner_user_id: string | null;
      owner_email: string;
      business_name: string | null;
      plan: string;
      billing_period: string;
      edition: string;
      status: string;
      payment_status: string;
      amount_paid: number;
      license_key_hint: string | null;
      created_at: string | null;
      activated_at: string | null;
      expires_at: string | null;
      is_currently_valid: boolean;
    }>) {
      seenLicenseIds.add(row.license_id);
      licenses.push({
        licenseId: row.license_id,
        ownerUserId: row.owner_user_id ?? null,
        email: row.owner_email,
        businessName: row.business_name,
        plan: row.plan,
        billingDuration: row.billing_period,
        planName: row.edition,
        licenseStatus: row.status,
        paymentStatus: row.payment_status,
        amountInr: row.amount_paid,
        licenseKeyHint: row.license_key_hint,
        purchasedAt: row.created_at,
        activatedAt: row.activated_at ?? null,
        expiresAt: row.expires_at,
        isCurrentlyValid: row.is_currently_valid,
      });
    }
  }

  // 2. Check reserved / pending-payment reservations via RPC
  const resRpc = await rpcClient.rpc('zp_get_reserved_accounts_anon', {
    p_email: email,
    p_z_pin: zPin,
  });

  if (Array.isArray(resRpc.data)) {
    for (const row of resRpc.data as Array<{
      purchase_id: string;
      email: string;
      business_name: string;
      plan: string;
      status: string;
      expected_amount_paise: number | null;
      razorpay_order_id: string | null;
      created_at: string;
    }>) {
      seenReservationIds.add(row.purchase_id);
      pendingReservations.push({
        purchaseId: row.purchase_id,
        email: row.email,
        businessName: row.business_name,
        plan: row.plan === 'TEST_1_INR' ? 'STANDARD_MONTHLY' : row.plan,
        planName: formatPlanDisplayName(
          row.plan === 'TEST_1_INR' ? 'STANDARD_MONTHLY' : row.plan
        ),
        status: row.status,
        expectedAmountPaise: row.expected_amount_paise,
        razorpayOrderId: row.razorpay_order_id,
        createdAt: row.created_at,
      });
    }
  }

  // 3. If serviceClient is configured, also support legacy Argon2id hashes in license_reservation / licenses
  if (serviceClient) {
    const { data: resRows } = await serviceClient
      .from('license_reservation')
      .select('id, email, business_name, plan, status, expected_amount_paise, razorpay_order_id, pin_hash, created_at, converted_license_id')
      .ilike('email', email)
      .in('status', ['reserved', 'pending_payment', 'failed'])
      .is('converted_license_id', null)
      .order('created_at', { ascending: false });

    if (Array.isArray(resRows)) {
      for (const row of resRows) {
        if (seenReservationIds.has(row.id)) continue;
        if (typeof row.pin_hash === 'string' && row.pin_hash.startsWith('$argon2')) {
          try {
            const ok = await argon2.verify(row.pin_hash, zPin);
            if (ok) {
              seenReservationIds.add(row.id);
              pendingReservations.push({
                purchaseId: row.id,
                email: row.email,
                businessName: row.business_name,
                plan: row.plan === 'TEST_1_INR' ? 'STANDARD_MONTHLY' : row.plan,
                planName: formatPlanDisplayName(
                  row.plan === 'TEST_1_INR' ? 'STANDARD_MONTHLY' : row.plan
                ),
                status: row.status,
                expectedAmountPaise: row.expected_amount_paise,
                razorpayOrderId: row.razorpay_order_id,
                createdAt: row.created_at,
              });
            }
          } catch {
            // Ignore malformed hash
          }
        }
      }
    }

    const { data: licRows } = await serviceClient
      .from('licenses')
      .select('id, owner_user_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, license_key_hint, z_pin_hash, created_at, activated_at, expires_at')
      .ilike('owner_email', email)
      .eq('payment_status', 'paid')
      .order('created_at', { ascending: false });

    if (Array.isArray(licRows)) {
      for (const row of licRows) {
        if (seenLicenseIds.has(row.id)) continue;
        if (typeof row.z_pin_hash === 'string' && row.z_pin_hash.startsWith('$argon2')) {
          try {
            const ok = await argon2.verify(row.z_pin_hash, zPin);
            if (ok) {
              seenLicenseIds.add(row.id);
              licenses.push({
                licenseId: row.id,
                ownerUserId: row.owner_user_id ?? null,
                email: row.owner_email,
                businessName: row.business_name,
                plan: row.plan,
                billingDuration: row.billing_period,
                planName: row.edition,
                licenseStatus: row.status,
                paymentStatus: row.payment_status,
                amountInr: row.amount_paid,
                licenseKeyHint: row.license_key_hint,
                purchasedAt: row.created_at,
                activatedAt: row.activated_at ?? null,
                expiresAt: row.expires_at,
                isCurrentlyValid:
                  row.status === 'active' &&
                  row.payment_status === 'paid' &&
                  (!row.expires_at || new Date(row.expires_at).getTime() > Date.now()),
              });
            }
          } catch {
            // Ignore malformed hash
          }
        }
      }
    }
  }

  if (licenses.length === 0 && pendingReservations.length === 0) {
    const rpcErrMsg =
      resRpc.error?.message ||
      (licRes.error && !licRes.error.message.includes('Invalid email') ? licRes.error.message : '') ||
      'Invalid email address or Security Z-PIN.';
    return {
      statusCode: 401,
      body: {
        success: false,
        licenses: [],
        pendingReservations: [],
        error: rpcErrMsg,
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      licenses,
      pendingReservations,
    },
  };
}

/**
 * POST /api/licenses/verify-key
 * Verifies user email + raw license key against SHA-256 license_key_hash in public.licenses
 * and returns the authorized plan from the database.
 */
export async function processVerifyLicenseKey(
  rawBody: unknown,
  clientIp: string
): Promise<AccountHandlerResult> {
  if (isRateLimited(clientIp)) {
    return {
      statusCode: 429,
      body: { error: 'Too many verification attempts. Please wait a few minutes and try again.' },
    };
  }

  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
    email?: unknown;
    licenseKey?: unknown;
    license_key?: unknown;
  };

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const rawKey =
    typeof body.licenseKey === 'string'
      ? body.licenseKey.trim().toUpperCase()
      : typeof body.license_key === 'string'
      ? body.license_key.trim().toUpperCase()
      : '';

  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { statusCode: 400, body: { error: 'Please enter a valid registered email address.' } };
  }
  if (!rawKey || rawKey.length < 12) {
    return { statusCode: 400, body: { error: 'Please enter a valid license key.' } };
  }

  const anonClient = getAnonClient();
  const serviceClient = getServiceClient();
  const rpcClient = serviceClient || anonClient;

  if (!rpcClient) {
    return { statusCode: 500, body: { error: 'Supabase configuration is missing on the server.' } };
  }

  const { data, error } = await rpcClient.rpc('zp_verify_license_by_email_and_key', {
    p_email: email,
    p_license_key: rawKey,
  });

  if (error && (error.code === 'PGRST202' || error.code === '42883') && serviceClient) {
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
    const { data: directLic } = await serviceClient
      .from('licenses')
      .select('id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, license_key_hint, created_at, activated_at, expires_at')
      .ilike('owner_email', email)
      .eq('license_key_hash', keyHash)
      .eq('payment_status', 'paid')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!directLic) {
      await serviceClient.from('license_events').insert({
        actor_email: email,
        event_type: 'license_activation_failed',
        event_details: { source: 'service_verify_license_key' },
      });
      return {
        statusCode: 401,
        body: {
          success: false,
          authorized: false,
          error: 'No paid license matches this email address and license key.',
        },
      };
    }

    if (directLic.status === 'revoked') {
      return {
        statusCode: 403,
        body: {
          success: false,
          authorized: false,
          error: 'This license has been revoked.',
        },
      };
    }

    const nowIso = new Date().toISOString();
    if (directLic.expires_at && new Date(directLic.expires_at).getTime() <= Date.now()) {
      if (directLic.status !== 'expired') {
        await serviceClient
          .from('licenses')
          .update({ status: 'expired', license_status: 'expired', updated_at: nowIso })
          .eq('id', directLic.id);
      }
      return {
        statusCode: 403,
        body: {
          success: false,
          authorized: false,
          error: 'This license has expired. Please renew to continue.',
        },
      };
    }

    let finalStatus = directLic.status;
    let finalActivatedAt = directLic.activated_at;
    if (directLic.status === 'pending_activation') {
      finalStatus = 'active';
      finalActivatedAt = directLic.activated_at || nowIso;
      await serviceClient
        .from('licenses')
        .update({
          status: 'active',
          license_status: 'active',
          activated_at: finalActivatedAt,
          updated_at: nowIso,
        })
        .eq('id', directLic.id);
      await serviceClient.from('license_events').insert({
        license_id: directLic.id,
        actor_email: email,
        event_type: 'license_activated',
        event_details: { source: 'email_and_key_verification' },
      });
    }

    return {
      statusCode: 200,
      body: {
        success: true,
        authorized: true,
        license: {
          licenseId: directLic.id,
          email: directLic.owner_email,
          businessName: directLic.business_name,
          plan: directLic.plan,
          billingDuration: directLic.billing_period,
          planName: directLic.edition,
          licenseStatus: finalStatus,
          paymentStatus: directLic.payment_status,
          amountInr: directLic.amount_paid,
          licenseKeyHint: directLic.license_key_hint,
          purchasedAt: directLic.created_at,
          activatedAt: finalActivatedAt,
          expiresAt: directLic.expires_at,
          isCurrentlyValid:
            finalStatus === 'active' &&
            (!directLic.expires_at || new Date(directLic.expires_at).getTime() > Date.now()),
        },
      },
    };
  }

  if (error) {
    const isMissingRpc =
      error.code === 'PGRST202' ||
      error.code === '42883' ||
      (error.message || '').toLowerCase().includes('could not find the function');
    return {
      statusCode: isMissingRpc ? 503 : 401,
      body: {
        success: false,
        authorized: false,
        error: isMissingRpc
          ? 'Please run supabase/migrations/20261207_final_license_architecture.sql in your Supabase SQL Editor to enable license key lookup. You can sign in using Account Login (Z-PIN) right now.'
          : error.message || 'No paid license matches this email address and license key.',
      },
    };
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        license_id: string;
        owner_email: string;
        business_name: string | null;
        plan: string;
        billing_period: string;
        edition: string;
        status: string;
        payment_status: string;
        amount_paid: number;
        license_key_hint: string | null;
        created_at: string | null;
        activated_at: string | null;
        expires_at: string | null;
        is_currently_valid: boolean;
      }
    | undefined;

  if (!row || !row.license_id) {
    return {
      statusCode: 401,
      body: {
        success: false,
        authorized: false,
        error: 'No paid license matches this email address and license key.',
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      authorized: true,
      license: {
        licenseId: row.license_id,
        email: row.owner_email,
        businessName: row.business_name,
        plan: row.plan,
        billingDuration: row.billing_period,
        planName: row.edition,
        licenseStatus: row.status,
        paymentStatus: row.payment_status,
        amountInr: row.amount_paid,
        licenseKeyHint: row.license_key_hint,
        purchasedAt: row.created_at,
        activatedAt: row.activated_at,
        expiresAt: row.expires_at,
        isCurrentlyValid: row.is_currently_valid,
      },
    },
  };
}
