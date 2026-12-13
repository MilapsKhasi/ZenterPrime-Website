import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { argon2id } from 'hash-wasm';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { type Step1AllowedPlan } from './step1PurchaseHandler.js';
import {
  generateLicenseKeyMaterials,
  recordFailedPaymentAttempt,
  upsertLiveLicensePayment,
  verifyAndIssueLicenseFromRazorpay,
} from './issueLicense.js';
import { sendLicenseIssuedEmail } from './emailService.js';

export interface RazorpayHandlerResult {
  statusCode: number;
  body: Record<string, unknown>;
}

export const LAUNCH_TIMESTAMP_MS = Date.parse('2026-12-31T00:00:00+05:30');

export function isServerLaunched(nowMs: number = Date.now()): boolean {
  return nowMs >= LAUNCH_TIMESTAMP_MS;
}

interface PlanSpec {
  code: Step1AllowedPlan;
  tier: 'standard' | 'professional';
  billingPeriod: 'monthly' | 'yearly' | 'lifetime';
  planName: string;
  amountInr: number;
  amountPaise: number;
}

const PLAN_SPECS: Readonly<Record<Step1AllowedPlan, PlanSpec>> = Object.freeze({
  EDUCATIONAL: {
    code: 'EDUCATIONAL',
    tier: 'standard',
    billingPeriod: 'monthly',
    planName: 'Educational (Test)',
    amountInr: 1,
    amountPaise: 100,
  },
  STANDARD_MONTHLY: {
    code: 'STANDARD_MONTHLY',
    tier: 'standard',
    billingPeriod: 'monthly',
    planName: 'Standard Monthly',
    amountInr: 499,
    amountPaise: 49900,
  },
  STANDARD_YEARLY: {
    code: 'STANDARD_YEARLY',
    tier: 'standard',
    billingPeriod: 'yearly',
    planName: 'Standard Yearly',
    amountInr: 4999,
    amountPaise: 499900,
  },
  STANDARD_LIFETIME: {
    code: 'STANDARD_LIFETIME',
    tier: 'standard',
    billingPeriod: 'lifetime',
    planName: 'Standard Lifetime',
    amountInr: 24999,
    amountPaise: 2499900,
  },
  PROFESSIONAL_MONTHLY: {
    code: 'PROFESSIONAL_MONTHLY',
    tier: 'professional',
    billingPeriod: 'monthly',
    planName: 'Professional Monthly',
    amountInr: 999,
    amountPaise: 99900,
  },
  PROFESSIONAL_YEARLY: {
    code: 'PROFESSIONAL_YEARLY',
    tier: 'professional',
    billingPeriod: 'yearly',
    planName: 'Professional Yearly',
    amountInr: 9999,
    amountPaise: 999900,
  },
  PROFESSIONAL_LIFETIME: {
    code: 'PROFESSIONAL_LIFETIME',
    tier: 'professional',
    billingPeriod: 'lifetime',
    planName: 'Professional Lifetime',
    amountInr: 49999,
    amountPaise: 4999900,
  },
});

const PLAN_ALIAS_MAP: Readonly<Record<string, Step1AllowedPlan>> = Object.freeze({
  educational: 'EDUCATIONAL',
  'educational-free': 'EDUCATIONAL',
  'standard-monthly': 'STANDARD_MONTHLY',
  standard_monthly: 'STANDARD_MONTHLY',
  'standard-yearly': 'STANDARD_YEARLY',
  standard_yearly: 'STANDARD_YEARLY',
  'standard-lifetime': 'STANDARD_LIFETIME',
  standard_lifetime: 'STANDARD_LIFETIME',
  'professional-monthly': 'PROFESSIONAL_MONTHLY',
  professional_monthly: 'PROFESSIONAL_MONTHLY',
  'professional-yearly': 'PROFESSIONAL_YEARLY',
  professional_yearly: 'PROFESSIONAL_YEARLY',
  'professional-lifetime': 'PROFESSIONAL_LIFETIME',
  professional_lifetime: 'PROFESSIONAL_LIFETIME',
  standard: 'STANDARD_YEARLY',
  monthly: 'PROFESSIONAL_MONTHLY',
  yearly: 'PROFESSIONAL_YEARLY',
  lifetime: 'PROFESSIONAL_LIFETIME',
});

const FOUNDING_COUPON_CODES = new Set([
  'NGTD-3960',
  'ROTG-3579',
  '2958-GEIC',
  'HYNX-2059',
  'CORP-4020',
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ZPIN_REGEX = /^\d{4,6}$/;
const CURRENCY_REGEX = /^[A-Z]{3}$/;
const HEX_SIG_REGEX = /^[0-9a-f]{64}$/i;
const RZP_ID_REGEX = /^[a-zA-Z0-9_]{4,80}$/;

const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 40;
const rateLimitMap = new Map<string, number[]>();

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://blbaolnlzohguwqiyflg.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJsYmFvbG5sem9oZ3V3cWl5ZmxnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgxMjY2ODgsImV4cCI6MjA4MzcwMjY4OH0.nGCG_M3-m2hNnP8Nu0aftZ1Ug0OheU5GmbGNr-Iwxxg';

let cachedAnonClient: { url: string; key: string; client: SupabaseClient } | null = null;
let cachedServiceClient: { url: string; key: string; client: SupabaseClient } | null = null;

function cleanEnvValue(value: string | undefined): string {
  return (value || '').trim().replace(/^["']|["']$/g, '');
}

function getRazorpayCredentials(): { keyId: string; keySecret: string } | null {
  const keyId = cleanEnvValue(process.env.RAZORPAY_KEY_ID);
  const keySecret = cleanEnvValue(process.env.RAZORPAY_KEY_SECRET);
  if (!keyId || !keySecret) {
    return null;
  }
  return { keyId, keySecret };
}

export function isRazorpayConfigured(): boolean {
  return Boolean(getRazorpayCredentials());
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  for (const [entryIp, timestamps] of rateLimitMap.entries()) {
    const active = timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (active.length === 0) {
      rateLimitMap.delete(entryIp);
    } else {
      rateLimitMap.set(entryIp, active);
    }
  }

  const key = ip || 'unknown';
  const current = rateLimitMap.get(key) || [];
  if (current.length >= MAX_REQUESTS_PER_WINDOW) {
    return true;
  }
  current.push(now);
  rateLimitMap.set(key, current);
  return false;
}

function resolvePlanSpec(rawPlan: unknown): PlanSpec | null {
  if (typeof rawPlan !== 'string') {
    return null;
  }
  const trimmed = rawPlan.trim();
  const upperNormalized = trimmed.replace(/-/g, '_').toUpperCase() as Step1AllowedPlan;
  if (PLAN_SPECS[upperNormalized]) {
    return PLAN_SPECS[upperNormalized];
  }
  const alias = PLAN_ALIAS_MAP[trimmed.toLowerCase()];
  if (alias && PLAN_SPECS[alias]) {
    return PLAN_SPECS[alias];
  }
  return null;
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
  const cleaned = rawKey.trim().replace(/^["']|["']$/g, '');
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
        // Ignore malformed token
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

function getSupabaseAnonClient(): SupabaseClient | null {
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

function getSupabaseServiceClient(): SupabaseClient | null {
  const url = resolveSupabaseUrl();
  const rawKey = cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!url || !rawKey) {
    return null;
  }
  const key = normalizeJwtKey(rawKey, url);
  if (decodeJwtRole(key) !== 'service_role') {
    return null;
  }
  if (cachedServiceClient && cachedServiceClient.url === url && cachedServiceClient.key === key) {
    return cachedServiceClient.client;
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  cachedServiceClient = { url, key, client };
  return client;
}

function buildReceipt(rawReceipt: unknown, purchaseId?: string): string {
  if (typeof rawReceipt === 'string') {
    const cleaned = rawReceipt.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40);
    if (cleaned.length >= 3) {
      return cleaned;
    }
  }
  if (purchaseId) {
    const shortPurchase = purchaseId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16);
    if (shortPurchase) {
      return `zp_${shortPurchase}_${Date.now().toString(36)}`.slice(0, 40);
    }
  }
  return `zp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`.slice(0, 40);
}

function sanitizeNotes(rawNotes: unknown): Record<string, string> {
  if (!rawNotes || typeof rawNotes !== 'object' || Array.isArray(rawNotes)) {
    return {};
  }
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(rawNotes as Record<string, unknown>)) {
    if (count >= 15) break;
    const cleanKey = k.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 40);
    if (!cleanKey) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[cleanKey] = String(v).replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 200);
      count += 1;
    }
  }
  return out;
}

function extractRazorpayErrorInfo(err: unknown): {
  isAuthError: boolean;
  isAccessDenied: boolean;
  message: string;
} {
  const errObj = (err && typeof err === 'object' ? err : {}) as {
    statusCode?: unknown;
    error?: { code?: unknown; description?: unknown; reason?: unknown };
    message?: unknown;
  };

  const statusCode = typeof errObj.statusCode === 'number' ? errObj.statusCode : 0;
  const description =
    typeof errObj.error?.description === 'string'
      ? errObj.error.description
      : typeof errObj.message === 'string'
      ? errObj.message
      : 'Razorpay gateway request failed.';
  const lowerMsg = description.toLowerCase();

  const isAuthError =
    statusCode === 401 ||
    lowerMsg.includes('authentication failed') ||
    lowerMsg.includes('invalid api key') ||
    lowerMsg.includes('key_id');

  const isAccessDenied =
    !isAuthError &&
    (statusCode === 403 ||
      lowerMsg.includes('access denied') ||
      lowerMsg.includes('ip address') ||
      lowerMsg.includes('whitelist'));

  return { isAuthError, isAccessDenied, message: description };
}

interface RpcLicenseRow {
  license_id: string;
  owner_user_id: string | null;
  owner_email: string;
  business_name: string | null;
  plan: 'standard' | 'professional';
  billing_period: 'monthly' | 'yearly' | 'lifetime';
  edition: string;
  status: string;
  payment_status: string;
  amount_paid: number;
  license_key_hint: string | null;
  created_at: string | null;
  activated_at?: string | null;
  expires_at: string | null;
  payment_reference?: string | null;
  activation_key?: string | null;
  already_issued?: boolean;
}

function mapIssuedLicenseRow(
  row: RpcLicenseRow,
  overridePaymentRef?: string,
  overrideAmountInr?: number,
  overridePlanName?: string
) {
  return {
    licenseId: row.license_id,
    ownerUserId: row.owner_user_id ?? null,
    email: row.owner_email,
    businessName: row.business_name || '',
    plan: row.plan,
    billingDuration: row.billing_period,
    planName: overridePlanName || row.edition,
    licenseStatus: row.status,
    paymentStatus: 'paid',
    amountInr: typeof overrideAmountInr === 'number' ? overrideAmountInr : row.amount_paid,
    licenseKeyHint: row.license_key_hint,
    purchasedAt: row.created_at,
    expiresAt: row.expires_at,
    paymentReference: overridePaymentRef || row.payment_reference || null,
    ...(row.activation_key ? { activationKey: row.activation_key } : {}),
    ...(typeof row.already_issued === 'boolean' ? { alreadyIssued: row.already_issued } : {}),
  };
}

async function recordFailedPaymentViaAnon(
  anonClient: SupabaseClient,
  params: {
    orderId: string;
    paymentId: string | null;
    reason: string;
    metadata: Record<string, unknown>;
    signature?: string | null;
  }
): Promise<void> {
  const res5 = await anonClient.rpc('zp_record_failed_payment', {
    p_razorpay_order_id: params.orderId,
    p_payment_id: params.paymentId,
    p_reason: params.reason.slice(0, 500),
    p_metadata: params.metadata,
    p_razorpay_signature: params.signature || null,
  });

  if (res5.error && (res5.error.code === 'PGRST202' || res5.error.code === '42883')) {
    const res4 = await anonClient.rpc('zp_record_failed_payment', {
      p_razorpay_order_id: params.orderId,
      p_payment_id: params.paymentId,
      p_reason: params.reason.slice(0, 500),
      p_metadata: params.metadata,
    });
    if (res4.error) {
      console.error('Anon failed payment 4-arg RPC error:', res4.error.code, res4.error.message);
    }
  } else if (res5.error) {
    console.error('Anon failed payment RPC error:', res5.error.code, res5.error.message);
  }
}

const COUPON_CUSTOMER_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'NGTD-3960': '1st Customer',
  'ROTG-3579': '2nd Customer',
  '2958-GEIC': '3rd Customer',
  'HYNX-2059': '4th Customer',
  'CORP-4020': '5th Customer',
});

async function issueAndRecordLicense(params: {
  planSpec: PlanSpec;
  email: string;
  businessName: string;
  zPin: string;
  idempotencyKey: string;
  paymentReference: string;
  razorpayOrderId: string;
  razorpaySignature?: string;
  purchaseId?: string;
  amountInr: number;
  gateway: 'razorpay' | 'coupon_free_period';
  couponCode?: string | null;
}) {
  const anonClient = getSupabaseAnonClient();
  const serviceClient = getSupabaseServiceClient();
  if (!serviceClient && !anonClient) {
    throw new Error('Supabase configuration is missing or invalid on the server.');
  }

  const amountPaise =
    params.gateway === 'coupon_free_period'
      ? 0
      : params.planSpec.code === 'EDUCATIONAL'
      ? 100
      : params.planSpec.amountPaise;

  let row: RpcLicenseRow | undefined;

  if (serviceClient) {
    const normalizedEmail = params.email.trim().toLowerCase();
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validPurchaseUuid =
      params.purchaseId && uuidRegex.test(params.purchaseId) ? params.purchaseId : null;

    // 1. Idempotency check by idempotency_key or payment_id
    const { data: existingLic } = await serviceClient
      .from('licenses')
      .select(
        'id, owner_user_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, license_key_hint, created_at, activated_at, expires_at, payment_reference'
      )
      .or(`idempotency_key.eq.${params.idempotencyKey},payment_id.eq.${params.paymentReference}`)
      .limit(1)
      .maybeSingle<{
        id: string;
        owner_user_id: string | null;
        owner_email: string;
        business_name: string | null;
        plan: 'standard' | 'professional';
        billing_period: 'monthly' | 'yearly' | 'lifetime';
        edition: string;
        status: string;
        payment_status: string;
        amount_paid: number;
        license_key_hint: string | null;
        created_at: string | null;
        activated_at: string | null;
        expires_at: string | null;
        payment_reference: string | null;
      }>();

    let resPinHash = '';
    if (validPurchaseUuid) {
      const { data: resPinRow } = await serviceClient
        .from('license_reservation')
        .select('pin_hash')
        .eq('id', validPurchaseUuid)
        .maybeSingle<{ pin_hash: string }>();
      if (resPinRow?.pin_hash) {
        resPinHash = resPinRow.pin_hash;
      }
    }
    if (!resPinHash) {
      resPinHash = await argon2id({
        password: params.zPin,
        salt: crypto.randomBytes(16),
        parallelism: 1,
        iterations: 3,
        memorySize: 65536,
        hashLength: 32,
        outputType: 'encoded',
      });
    }

    if (existingLic) {
      row = {
        license_id: existingLic.id,
        owner_user_id: existingLic.owner_user_id,
        owner_email: existingLic.owner_email,
        business_name: existingLic.business_name,
        plan: existingLic.plan,
        billing_period: existingLic.billing_period,
        edition: existingLic.edition,
        status: existingLic.status,
        payment_status: existingLic.payment_status,
        amount_paid: existingLic.amount_paid,
        license_key_hint: existingLic.license_key_hint,
        created_at: existingLic.created_at,
        activated_at: existingLic.activated_at,
        expires_at: existingLic.expires_at,
        payment_reference: existingLic.payment_reference,
        already_issued: true,
      };
    } else {
      const keyMaterials = generateLicenseKeyMaterials(params.planSpec.code);
      const nowDate = new Date();
      const nowIso = nowDate.toISOString();
      let expiresAtIso: string | null = null;
      if (params.planSpec.billingPeriod === 'yearly') {
        const exp = new Date(nowDate);
        exp.setFullYear(exp.getFullYear() + 1);
        expiresAtIso = exp.toISOString();
      } else if (params.planSpec.billingPeriod === 'monthly') {
        const exp = new Date(nowDate);
        exp.setMonth(exp.getMonth() + 1);
        expiresAtIso = exp.toISOString();
      }

      const { data: insertedLic, error: licInsertErr } = await serviceClient
        .from('licenses')
        .insert({
          user_id: null,
          owner_user_id: null,
          owner_email: normalizedEmail,
          business_name: params.businessName,
          license_key: null,
          license_key_hash: keyMaterials.keyHash,
          license_key_hint: keyMaterials.keyHint,
          idempotency_key: params.idempotencyKey,
          edition: params.planSpec.planName,
          plan: params.planSpec.tier,
          billing_period: params.planSpec.billingPeriod,
          license_status: 'pending_activation',
          status: 'pending_activation',
          amount_paid: params.amountInr,
          amount_paise: amountPaise,
          activated_at: null,
          expires_at: expiresAtIso,
          payment_id: params.paymentReference,
          payment_reference: params.paymentReference,
          razorpay_order_id: params.razorpayOrderId || null,
          reservation_id: validPurchaseUuid,
          payment_status: 'paid',
          z_pin_hash: resPinHash,
          metadata: {
            gateway: params.gateway,
            razorpay_order_id: params.razorpayOrderId,
            razorpay_payment_id: params.paymentReference,
            ...(validPurchaseUuid ? { purchase_id: validPurchaseUuid } : {}),
            ...(params.couponCode ? { coupon_code: params.couponCode } : {}),
          },
          created_at: nowIso,
          updated_at: nowIso,
        })
        .select(
          'id, owner_user_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, license_key_hint, created_at, activated_at, expires_at, payment_reference'
        )
        .single<{
          id: string;
          owner_user_id: string | null;
          owner_email: string;
          business_name: string | null;
          plan: 'standard' | 'professional';
          billing_period: 'monthly' | 'yearly' | 'lifetime';
          edition: string;
          status: string;
          payment_status: string;
          amount_paid: number;
          license_key_hint: string | null;
          created_at: string | null;
          activated_at: string | null;
          expires_at: string | null;
          payment_reference: string | null;
        }>();

      if (licInsertErr || !insertedLic) {
        throw new Error(
          licInsertErr?.message || 'Unable to issue license key after payment verification.'
        );
      }

      row = {
        license_id: insertedLic.id,
        owner_user_id: insertedLic.owner_user_id,
        owner_email: insertedLic.owner_email,
        business_name: insertedLic.business_name,
        plan: insertedLic.plan,
        billing_period: insertedLic.billing_period,
        edition: insertedLic.edition,
        status: insertedLic.status,
        payment_status: insertedLic.payment_status,
        amount_paid: insertedLic.amount_paid,
        license_key_hint: insertedLic.license_key_hint,
        created_at: insertedLic.created_at,
        activated_at: insertedLic.activated_at,
        expires_at: insertedLic.expires_at,
        payment_reference: insertedLic.payment_reference,
        activation_key: keyMaterials.rawKey,
        already_issued: false,
      };

      await serviceClient.from('license_events').insert([
        {
          license_id: insertedLic.id,
          reservation_id: validPurchaseUuid,
          actor_email: normalizedEmail,
          razorpay_order_id: params.razorpayOrderId || null,
          payment_id: params.paymentReference,
          event_type: 'payment_verified',
          event_details: {
            amount_paise: amountPaise,
            currency: 'INR',
            gateway: params.gateway,
          },
        },
        {
          license_id: insertedLic.id,
          reservation_id: validPurchaseUuid,
          actor_email: normalizedEmail,
          razorpay_order_id: params.razorpayOrderId || null,
          payment_id: params.paymentReference,
          event_type: 'license_issued',
          event_details: {
            plan: params.planSpec.tier,
            billing_period: params.planSpec.billingPeriod,
            expires_at: expiresAtIso,
            key_hint: keyMaterials.keyHint,
            gateway: params.gateway,
          },
        },
      ]);
    }

    if (params.couponCode && COUPON_CUSTOMER_LABELS[params.couponCode]) {
      await serviceClient
        .from('coupons')
        .upsert(
          {
            coupon_for: COUPON_CUSTOMER_LABELS[params.couponCode],
            coupon_code: params.couponCode,
            registered_email: normalizedEmail,
            business_name: params.businessName,
            license_plan: params.planSpec.code,
          },
          { onConflict: 'coupon_code', ignoreDuplicates: true }
        );
    }

    await upsertLiveLicensePayment(serviceClient, {
      licenseId: row.license_id,
      reservationId: validPurchaseUuid,
      email: params.email,
      businessName: params.businessName,
      plan: params.planSpec.tier,
      billingPeriod: params.planSpec.billingPeriod,
      amountInr: params.amountInr,
      amountPaise,
      currency: 'INR',
      paymentStatus: 'paid',
      orderId: params.razorpayOrderId || '',
      paymentId: params.paymentReference,
      signature: params.razorpaySignature || null,
      zPinHash: resPinHash,
      provider: params.gateway,
      idempotencyKey:
        params.idempotencyKey || `rzp_${params.razorpayOrderId || 'direct'}_${params.paymentReference}`,
      payload: {
        razorpay_order_id: params.razorpayOrderId,
        ...(validPurchaseUuid ? { purchase_id: validPurchaseUuid } : {}),
        ...(params.couponCode ? { coupon_code: params.couponCode } : {}),
      },
    });

    if (validPurchaseUuid) {
      const expectedAmountPaise =
        params.planSpec.code === 'EDUCATIONAL'
          ? PLAN_SPECS.STANDARD_MONTHLY.amountPaise
          : params.planSpec.amountPaise;

      const { error: resUpdErr } = await serviceClient
        .from('license_reservation')
        .update({
          status: 'paid',
          expected_amount_paise: expectedAmountPaise,
          converted_license_id: row.license_id,
          converted_at: new Date().toISOString(),
        })
        .eq('id', validPurchaseUuid);
      if (resUpdErr) {
        console.error(
          'Service-role license_reservation update error:',
          resUpdErr.code,
          resUpdErr.message
        );
      }
    }
  } else if (anonClient) {
    const { data, error } = await anonClient.rpc('zp_issue_license_anon', {
      p_plan: params.planSpec.tier,
      p_billing_period: params.planSpec.billingPeriod,
      p_email: params.email,
      p_business_name: params.businessName,
      p_z_pin: params.zPin,
      p_idempotency_key: params.idempotencyKey,
    });

    if (error) {
      throw new Error(error.message || 'Unable to issue license key after payment verification.');
    }

    row = (Array.isArray(data) ? data[0] : data) as RpcLicenseRow | undefined;
    if (!row || !row.license_id) {
      throw new Error('License issuance returned an empty record.');
    }
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validReservationUuid =
      params.purchaseId && uuidRegex.test(params.purchaseId) ? params.purchaseId : null;
    const { error: syncErr } = await anonClient.rpc('zp_record_paid_checkout_anon', {
      p_license_id: row.license_id,
      p_reservation_id: validReservationUuid,
      p_email: params.email,
      p_razorpay_order_id: params.razorpayOrderId || '',
      p_payment_id: params.paymentReference,
      p_razorpay_signature: params.razorpaySignature || null,
      p_amount_inr: params.amountInr,
      p_amount_paise: amountPaise,
      p_gateway: params.gateway,
      p_metadata: {
        razorpay_order_id: params.razorpayOrderId,
        razorpay_payment_id: params.paymentReference,
        ...(params.purchaseId ? { purchase_id: params.purchaseId } : {}),
        ...(params.couponCode ? { coupon_code: params.couponCode } : {}),
      },
    });
    if (syncErr) {
      console.error('Anon payment audit sync failed:', syncErr.code, syncErr.message);
      if (
        syncErr.code === 'PGRST202' ||
        syncErr.code === '42883' ||
        syncErr.code === '42703' ||
        (syncErr.message || '').toLowerCase().includes('does not exist')
      ) {
        throw new Error(
          'Payment was verified, but SUPABASE_SERVICE_ROLE_KEY is missing from your runtime Secrets (and the anon RPC schema differs). Add SUPABASE_SERVICE_ROLE_KEY in AI Studio Secrets and retry.'
        );
      }
      throw new Error(`Payment verified, but database payment sync failed: ${syncErr.message}`);
    }
  }

  if (!row || !row.license_id) {
    throw new Error('License issuance returned an empty record.');
  }

  const resolvedDisplayEdition =
    params.planSpec.code === 'EDUCATIONAL'
      ? params.planSpec.planName
      : row.edition;

  if (row.activation_key && !row.already_issued) {
    try {
      await sendLicenseIssuedEmail({
        toEmail: params.email,
        businessName: params.businessName,
        planName: resolvedDisplayEdition,
        billingDuration: row.billing_period,
        activationKey: row.activation_key,
        expiresAt: row.expires_at,
        paymentId: params.paymentReference,
      });
    } catch (emailErr) {
      console.warn('Non-fatal Resend email warning:', emailErr);
    }
  }

  return mapIssuedLicenseRow(
    row,
    params.paymentReference,
    params.amountInr,
    params.planSpec.code === 'EDUCATIONAL'
      ? params.planSpec.planName
      : undefined
  );
}

/**
 * POST /api/create-order  &  POST /api/razorpay/create-order
 * Creates a Razorpay Standard Checkout order via https://api.razorpay.com/v1/orders.
 */
export async function processCreateRazorpayOrder(
  rawBody: unknown,
  clientIp: string
): Promise<RazorpayHandlerResult> {
  if (!isServerLaunched()) {
    return {
      statusCode: 403,
      body: {
        preLaunch: true,
        error:
          'Online payments open on 31 December 2026 at 00:00:00 IST. Your license reservation is saved.',
      },
    };
  }

  if (isRateLimited(clientIp)) {
    return {
      statusCode: 429,
      body: { error: 'Too many payment requests. Please wait a moment and try again.' },
    };
  }

  const creds = getRazorpayCredentials();
  if (!creds) {
    return {
      statusCode: 401,
      body: { error: 'Razorpay API credentials are not configured on the server.' },
    };
  }

  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
    plan?: unknown;
    purchaseId?: unknown;
    email?: unknown;
    businessName?: unknown;
    couponCode?: unknown;
    zPin?: unknown;
    idempotencyKey?: unknown;
    amount?: unknown;
    currency?: unknown;
    receipt?: unknown;
    notes?: unknown;
  };

  const hasPlanField = typeof body.plan === 'string' && body.plan.trim().length > 0;
  let amountPaise = 0;
  let amountInr = 0;
  let currency = 'INR';
  let planName = 'ZenterPrime Order';
  const purchaseId =
    typeof body.purchaseId === 'string' ? body.purchaseId.trim().slice(0, 80) : undefined;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const businessName =
    typeof body.businessName === 'string'
      ? body.businessName.replace(/[\u0000-\u001F\u007F]/g, '').trim()
      : '';
  const couponCode =
    typeof body.couponCode === 'string'
      ? body.couponCode.trim().toUpperCase().replace(/\s+/g, '')
      : '';
  const zPin = typeof body.zPin === 'string' ? body.zPin.trim() : '';

  const notes: Record<string, string> = sanitizeNotes(body.notes);

  if (hasPlanField) {
    const planSpec = resolvePlanSpec(body.plan);
    if (!planSpec) {
      return {
        statusCode: 400,
        body: { error: 'Invalid license plan selected.' },
      };
    }

    // Handle Founding 5 eligible first-period free activation if applicable on Monthly/Yearly plans
    if (
      couponCode &&
      FOUNDING_COUPON_CODES.has(couponCode) &&
      planSpec.code !== 'EDUCATIONAL' &&
      planSpec.billingPeriod !== 'lifetime'
    ) {
      if (!email || !EMAIL_REGEX.test(email) || businessName.length < 2) {
        return {
          statusCode: 400,
          body: { error: 'Valid email and business name are required for coupon activation.' },
        };
      }
      if (!ZPIN_REGEX.test(zPin)) {
        return {
          statusCode: 400,
          body: { error: 'Security Z-PIN is required to complete free first-period activation.' },
        };
      }

      const serviceClient = getSupabaseServiceClient();
      if (serviceClient) {
        const { data: couponRow } = await serviceClient
          .from('coupons')
          .select('coupon_code, registered_email, license_plan')
          .eq('coupon_code', couponCode)
          .maybeSingle();

        if (
          couponRow &&
          String(couponRow.registered_email || '').toLowerCase() !== email
        ) {
          return {
            statusCode: 409,
            body: { error: 'Coupon already used, you cannot redeem this coupon.' },
          };
        }
      }

      try {
        const idemKey =
          typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
            ? `coupon_${body.idempotencyKey.trim()}`
            : `coupon_${purchaseId || crypto.randomUUID()}`;
        const paymentRef = `ZP-COUPON-${couponCode}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        const license = await issueAndRecordLicense({
          planSpec,
          email,
          businessName,
          zPin,
          idempotencyKey: idemKey,
          paymentReference: paymentRef,
          razorpayOrderId: '',
          purchaseId,
          amountInr: 0,
          gateway: 'coupon_free_period',
          couponCode,
        });

        return {
          statusCode: 200,
          body: {
            success: true,
            zeroAmountActivated: true,
            order_id: '',
            orderId: '',
            amount: 0,
            amountPaise: 0,
            amountInr: 0,
            currency: 'INR',
            keyId: creds.keyId,
            planName: planSpec.planName,
            testMode: creds.keyId.startsWith('rzp_test_'),
            license,
          },
        };
      } catch (err: unknown) {
        return {
          statusCode: 500,
          body: {
            error: err instanceof Error ? err.message : 'Unable to activate coupon license.',
          },
        };
      }
    }

    // Authoritative server-side plan pricing in paise
    amountPaise = planSpec.amountPaise;
    amountInr = planSpec.amountInr;
    planName = planSpec.planName;

    notes.plan = planSpec.code;
    if (purchaseId) notes.purchase_id = purchaseId;
    if (email) notes.email = email.slice(0, 120);
    if (businessName) notes.business_name = businessName.slice(0, 120);
  } else {
    // Direct order creation payload: { amount (paise), currency, receipt }
    const parsedAmount =
      typeof body.amount === 'number'
        ? body.amount
        : typeof body.amount === 'string' && body.amount.trim() !== ''
        ? Number(body.amount)
        : NaN;

    if (!Number.isFinite(parsedAmount) || !Number.isInteger(parsedAmount) || parsedAmount < 100) {
      return {
        statusCode: 400,
        body: {
          error: 'Amount must be an integer of at least 100 paise (INR 1.00).',
        },
      };
    }

    if (typeof body.currency === 'string' && body.currency.trim() !== '') {
      const upperCurrency = body.currency.trim().toUpperCase();
      if (!CURRENCY_REGEX.test(upperCurrency)) {
        return {
          statusCode: 400,
          body: { error: 'Currency must be a valid 3-letter ISO currency code (e.g. INR).' },
        };
      }
      currency = upperCurrency;
    }

    amountPaise = parsedAmount;
    amountInr = Math.round(parsedAmount / 100);
  }

  if (amountPaise < 100) {
    return {
      statusCode: 400,
      body: { error: 'Minimum Razorpay order amount is 100 paise.' },
    };
  }

  const receipt = buildReceipt(body.receipt, purchaseId);

  try {
    const razorpay = new Razorpay({
      key_id: creds.keyId,
      key_secret: creds.keySecret,
    });

    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency,
      receipt,
      notes,
    });

    // Attach order_id and expected_amount_paise to public.license_reservation
    const serviceClient = getSupabaseServiceClient();
    const anonClient = getSupabaseAnonClient();
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validPurchaseUuid = purchaseId && uuidRegex.test(purchaseId) ? purchaseId : null;

    if (serviceClient) {
      if (validPurchaseUuid) {
        const { error: resErr } = await serviceClient
          .from('license_reservation')
          .update({
            razorpay_order_id: order.id,
            expected_amount_paise: amountPaise,
            currency,
            status: 'pending_payment',
          })
          .eq('id', validPurchaseUuid)
          .in('status', ['reserved', 'pending_payment', 'failed']);
        if (resErr) {
          console.error('Service-role reservation order_id sync error:', resErr.code, resErr.message);
        }
      } else if (email && businessName.length >= 2 && ZPIN_REGEX.test(zPin) && notes.plan) {
        const dbPlan = notes.plan === 'EDUCATIONAL' ? 'STANDARD_MONTHLY' : notes.plan;
        const { error: rpcErr } = await serviceClient.rpc('zp_create_order_reservation', {
          p_email: email,
          p_business_name: businessName,
          p_raw_pin: zPin,
          p_plan: dbPlan,
          p_razorpay_order_id: order.id,
          p_expected_amount_paise: amountPaise,
          p_currency: currency,
          p_reservation_id: null,
        });
        if (rpcErr) {
          const pinHash = await argon2id({
            password: zPin,
            salt: crypto.randomBytes(16),
            parallelism: 1,
            iterations: 3,
            memorySize: 65536,
            hashLength: 32,
            outputType: 'encoded',
          });
          const { error: directInsErr } = await serviceClient.from('license_reservation').insert({
            email,
            business_name: businessName,
            pin_hash: pinHash,
            plan: dbPlan,
            status: 'pending_payment',
            razorpay_order_id: order.id,
            expected_amount_paise: amountPaise,
            currency,
          });
          if (directInsErr) {
            console.error(
              'Service-role order reservation insert error:',
              directInsErr.code,
              directInsErr.message
            );
          }
        }
      }
    } else if (anonClient && validPurchaseUuid) {
      const { error: attachErr } = await anonClient.rpc('zp_attach_order_to_reservation', {
        p_reservation_id: validPurchaseUuid,
        p_razorpay_order_id: order.id,
        p_expected_amount_paise: amountPaise,
        p_currency: currency,
      });
      if (attachErr) {
        console.error('Anon reservation order_id sync error:', attachErr.code, attachErr.message);
        if (attachErr.code === 'PGRST202' || attachErr.code === '42883') {
          return {
            statusCode: 503,
            body: {
              error:
                'Database setup incomplete: please execute supabase/migrations/20261207_final_license_architecture.sql in your Supabase SQL Editor (or add SUPABASE_SERVICE_ROLE_KEY to server secrets) before accepting payments.',
            },
          };
        }
      }
    }

    return {
      statusCode: 200,
      body: {
        success: true,
        order_id: order.id,
        orderId: order.id,
        amount: Number(order.amount),
        amountPaise: Number(order.amount),
        amountInr,
        currency: order.currency,
        receipt: order.receipt,
        keyId: creds.keyId,
        planName,
        testMode: creds.keyId.startsWith('rzp_test_'),
      },
    };
  } catch (err: unknown) {
    const { isAuthError, isAccessDenied, message } = extractRazorpayErrorInfo(err);
    const isLiveKey = creds.keyId.startsWith('rzp_live_');
    console.warn(
      'Razorpay orders.create rejected:',
      isAuthError ? 'auth_failed' : isAccessDenied ? 'access_denied' : 'api_error',
      message
    );
    return {
      statusCode: isAuthError ? 401 : isAccessDenied ? 422 : 500,
      body: {
        error: isAuthError
          ? 'Razorpay authentication failed. Generate an active Test Mode key pair (rzp_test_...) in Razorpay Dashboard and update RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in AI Studio Secrets (and .env).'
          : isAccessDenied
          ? isLiveKey
            ? 'Razorpay rejected this Live Mode key (Access Denied) because Live payments are restricted until KYC completes or by Server IP rules. Update RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in AI Studio Secrets to an active Test Mode key (rzp_test_...).'
            : 'Razorpay blocked this server IP (Access Denied). In Razorpay Dashboard -> Account & Settings -> API Keys, clear the Server IPs restriction for cloud hosting or allowlist your server public IP.'
          : message || 'Failed to create Razorpay payment order.',
      },
    };
  }
}

/**
 * POST /api/verify-payment  &  POST /api/razorpay/verify
 * Verifies Razorpay HMAC-SHA256 signature (order_id + "|" + payment_id) with timingSafeEqual.
 */
export async function processVerifyRazorpayPayment(
  rawBody: unknown,
  clientIp: string
): Promise<RazorpayHandlerResult> {
  if (isRateLimited(clientIp)) {
    return {
      statusCode: 429,
      body: { error: 'Too many verification attempts. Please wait a moment and try again.' },
    };
  }

  const creds = getRazorpayCredentials();
  if (!creds) {
    return {
      statusCode: 401,
      body: { error: 'Razorpay API credentials are not configured on the server.' },
    };
  }

  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
    razorpay_order_id?: unknown;
    razorpay_payment_id?: unknown;
    razorpay_signature?: unknown;
    purchaseId?: unknown;
    plan?: unknown;
    email?: unknown;
    businessName?: unknown;
    couponCode?: unknown;
    zPin?: unknown;
    idempotencyKey?: unknown;
  };

  const orderId =
    typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
  const paymentId =
    typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
  const signature =
    typeof body.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';

  if (!orderId || !paymentId || !signature) {
    return {
      statusCode: 400,
      body: {
        success: false,
        verified: false,
        error:
          'Missing required payment fields: razorpay_order_id, razorpay_payment_id, and razorpay_signature are all required.',
      },
    };
  }

  if (!RZP_ID_REGEX.test(orderId) || !RZP_ID_REGEX.test(paymentId)) {
    return {
      statusCode: 400,
      body: {
        success: false,
        verified: false,
        error: 'Invalid Razorpay order or payment identifier format.',
      },
    };
  }

  const expectedSignature = crypto
    .createHmac('sha256', creds.keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  let signatureMatches = false;
  if (HEX_SIG_REGEX.test(signature)) {
    const expectedBuf = Buffer.from(expectedSignature, 'hex');
    const receivedBuf = Buffer.from(signature.toLowerCase(), 'hex');
    if (expectedBuf.length === receivedBuf.length) {
      signatureMatches = crypto.timingSafeEqual(expectedBuf, receivedBuf);
    }
  }

  if (!signatureMatches) {
    const anonClient = getSupabaseAnonClient();
    await recordFailedPaymentAttempt({
      orderId,
      paymentId,
      signature,
      reason: 'Invalid Razorpay payment signature',
      metadata: { stage: 'signature_verification' },
    });
    if (!getSupabaseServiceClient() && anonClient) {
      await recordFailedPaymentViaAnon(anonClient, {
        orderId,
        paymentId,
        reason: 'Invalid Razorpay payment signature',
        metadata: { stage: 'signature_verification' },
        signature,
      });
    }
    return {
      statusCode: 400,
      body: {
        success: false,
        verified: false,
        error: 'Invalid Razorpay payment signature. Payment was not verified or marked as paid.',
      },
    };
  }

  // Prefer strict atomic reservation->license issuance when SUPABASE_SERVICE_ROLE_KEY & order reservation exist
  const serviceClient = getSupabaseServiceClient();
  if (serviceClient) {
    const { data: orderReservation } = await serviceClient
      .from('license_reservation')
      .select('id, razorpay_order_id')
      .eq('razorpay_order_id', orderId)
      .maybeSingle();

    if (orderReservation?.id) {
      const atomicResult = await verifyAndIssueLicenseFromRazorpay({
        orderId,
        paymentId,
        signature,
      });
      return atomicResult;
    }
  }

  // If ZenterPrime checkout fields are included, verify with Razorpay API & issue license
  const hasCheckoutContext =
    typeof body.plan === 'string' &&
    typeof body.email === 'string' &&
    typeof body.businessName === 'string';

  if (!hasCheckoutContext) {
    return {
      statusCode: 200,
      body: {
        success: true,
        verified: true,
        orderId,
        paymentId,
      },
    };
  }

  const planSpec = resolvePlanSpec(body.plan);
  if (!planSpec) {
    return {
      statusCode: 400,
      body: {
        success: false,
        verified: true,
        error: 'Verified payment, but selected license plan is invalid.',
      },
    };
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const businessName =
    typeof body.businessName === 'string'
      ? body.businessName.replace(/[\u0000-\u001F\u007F]/g, '').trim()
      : '';
  const zPin = typeof body.zPin === 'string' ? body.zPin.trim() : '';
  const purchaseId =
    typeof body.purchaseId === 'string' ? body.purchaseId.trim().slice(0, 80) : undefined;
  const couponCode =
    typeof body.couponCode === 'string'
      ? body.couponCode.trim().toUpperCase().replace(/\s+/g, '')
      : undefined;

  if (!EMAIL_REGEX.test(email) || businessName.length < 2 || businessName.length > 140) {
    return {
      statusCode: 400,
      body: {
        success: false,
        verified: true,
        error: 'Payment signature verified, but customer email or business name is invalid.',
      },
    };
  }

  if (!ZPIN_REGEX.test(zPin)) {
    return {
      statusCode: 400,
      body: {
        success: false,
        verified: true,
        error: `Payment signature verified (Payment ID: ${paymentId}), but Security Z-PIN session expired. Please contact support with your Payment ID.`,
      },
    };
  }

  // Verify payment status & amount directly with Razorpay API before issuing license
  try {
    const razorpay = new Razorpay({
      key_id: creds.keyId,
      key_secret: creds.keySecret,
    });
    let rzpPayment = (await razorpay.payments.fetch(paymentId)) as {
      order_id?: string | null;
      status?: string;
      amount?: number | string;
      currency?: string;
      error_description?: string | null;
      error_reason?: string | null;
    };

    if (rzpPayment && rzpPayment.order_id === orderId && rzpPayment.status === 'authorized') {
      rzpPayment = (await razorpay.payments.capture(
        paymentId,
        planSpec.amountPaise,
        'INR'
      )) as typeof rzpPayment;
    }

    if (
      !rzpPayment ||
      rzpPayment.order_id !== orderId ||
      Number(rzpPayment.amount) !== planSpec.amountPaise ||
      rzpPayment.status !== 'captured'
    ) {
      const failReason =
        rzpPayment?.error_description ||
        rzpPayment?.error_reason ||
        `Razorpay payment not captured (status: ${rzpPayment?.status || 'unknown'})`;
      const anonClient = getSupabaseAnonClient();
      if (getSupabaseServiceClient()) {
        await recordFailedPaymentAttempt({
          orderId,
          paymentId,
          signature,
          reason: failReason,
          metadata: { rzp_status: rzpPayment?.status || null },
        });
      } else if (anonClient) {
        await recordFailedPaymentViaAnon(anonClient, {
          orderId,
          paymentId,
          reason: failReason,
          metadata: { rzp_status: rzpPayment?.status || null },
          signature,
        });
      }
      return {
        statusCode: 400,
        body: {
          success: false,
          verified: false,
          error: `Payment was not captured (${rzpPayment?.status || 'failed'}). Your reservation remains saved so you can retry.`,
        },
      };
    }
  } catch (fetchErr) {
    console.warn('Razorpay payment fetch check warning:', fetchErr);
  }

  try {
    const idempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : `rzp_${orderId}_${paymentId}`;

    const license = await issueAndRecordLicense({
      planSpec,
      email,
      businessName,
      zPin,
      idempotencyKey,
      paymentReference: paymentId,
      razorpayOrderId: orderId,
      razorpaySignature: signature,
      purchaseId,
      amountInr: planSpec.amountInr,
      gateway: 'razorpay',
      couponCode,
    });

    return {
      statusCode: 200,
      body: {
        success: true,
        verified: true,
        orderId,
        paymentId,
        license,
      },
    };
  } catch (err: unknown) {
    console.error('License issuance error after verified Razorpay payment:', err);
    return {
      statusCode: 500,
      body: {
        success: false,
        verified: true,
        orderId,
        paymentId,
        error:
          err instanceof Error
            ? `${err.message} (Reference Payment ID: ${paymentId})`
            : `Payment verified, but license issuance failed. Reference Payment ID: ${paymentId}.`,
      },
    };
  }
}

export async function processRecordFailedRazorpayPayment(
  rawBody: unknown,
  clientIp: string
): Promise<RazorpayHandlerResult> {
  if (isRateLimited(clientIp)) {
    return {
      statusCode: 429,
      body: { error: 'Too many requests. Please wait a moment and try again.' },
    };
  }

  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
    razorpay_order_id?: unknown;
    orderId?: unknown;
    razorpay_payment_id?: unknown;
    paymentId?: unknown;
    reason?: unknown;
    description?: unknown;
    metadata?: unknown;
  };

  const orderId =
    typeof body.razorpay_order_id === 'string'
      ? body.razorpay_order_id.trim()
      : typeof body.orderId === 'string'
      ? body.orderId.trim()
      : '';
  const paymentId =
    typeof body.razorpay_payment_id === 'string'
      ? body.razorpay_payment_id.trim()
      : typeof body.paymentId === 'string'
      ? body.paymentId.trim()
      : '';
  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim()
      : typeof body.description === 'string' && body.description.trim()
      ? body.description.trim()
      : 'Razorpay payment failed';

  if (!orderId || !RZP_ID_REGEX.test(orderId)) {
    return {
      statusCode: 400,
      body: { success: false, error: 'Valid razorpay_order_id is required.' },
    };
  }

  const safePaymentId = paymentId && RZP_ID_REGEX.test(paymentId) ? paymentId : null;
  const safeMeta =
    body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
      ? (body.metadata as Record<string, unknown>)
      : {};

  if (getSupabaseServiceClient()) {
    await recordFailedPaymentAttempt({
      orderId,
      paymentId: safePaymentId,
      reason,
      metadata: safeMeta,
    });
  } else {
    const anonClient = getSupabaseAnonClient();
    if (anonClient) {
      await recordFailedPaymentViaAnon(anonClient, {
        orderId,
        paymentId: safePaymentId,
        reason,
        metadata: safeMeta,
        signature: null,
      });
    }
  }

  return {
    statusCode: 200,
    body: { success: true, recorded: true },
  };
}
