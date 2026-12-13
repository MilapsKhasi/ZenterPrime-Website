import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { sendLicenseIssuedEmail } from './emailService.js';

export interface IssuedLicenseResponse {
  licenseId: string;
  reservationId: string | null;
  ownerUserId: null;
  email: string;
  businessName: string;
  plan: 'standard' | 'professional';
  billingDuration: 'monthly' | 'yearly' | 'lifetime';
  planName: string;
  licenseStatus: string;
  paymentStatus: string;
  amountInr: number;
  amountPaise: number;
  licenseKeyHint: string | null;
  purchasedAt: string | null;
  expiresAt: string | null;
  paymentReference: string | null;
  razorpayOrderId: string | null;
  activationKey?: string;
  alreadyIssued: boolean;
  emailSent: boolean;
}

export interface IssueLicenseHandlerResult {
  statusCode: number;
  body: Record<string, unknown>;
}

interface ReservationRow {
  id: string;
  email: string;
  business_name: string;
  plan: string;
  status: string;
  razorpay_order_id: string | null;
  expected_amount_paise: number | null;
  currency: string | null;
  converted_license_id: string | null;
}

interface AtomicIssuedLicenseRow {
  license_id: string;
  reservation_id: string | null;
  owner_email: string;
  business_name: string | null;
  plan: 'standard' | 'professional';
  billing_period: 'monthly' | 'yearly' | 'lifetime';
  edition: string;
  status: string;
  payment_status: string;
  amount_paid: number;
  amount_paise: number;
  license_key_hint: string | null;
  created_at: string | null;
  expires_at: string | null;
  payment_id: string | null;
  razorpay_order_id: string | null;
  already_issued: boolean;
}

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://blbaolnlzohguwqiyflg.supabase.co';
const KEY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const HEX_SIG_REGEX = /^[0-9a-f]{64}$/i;
const RZP_ID_REGEX = /^[a-zA-Z0-9_]{4,80}$/;

let cachedServiceClient: { url: string; key: string; client: SupabaseClient } | null = null;

export function cleanEnvValue(value: string | undefined): string {
  return (value || '').trim().replace(/^["']|["']$/g, '');
}

export function getRazorpayCredentials(): { keyId: string; keySecret: string } | null {
  const keyId = cleanEnvValue(process.env.RAZORPAY_KEY_ID);
  const keySecret = cleanEnvValue(process.env.RAZORPAY_KEY_SECRET);
  if (!keyId || !keySecret) {
    return null;
  }
  return { keyId, keySecret };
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
        // Ignore invalid JWT segment
      }
    }
  }
  return jwtMatches[0];
}

export function resolveSupabaseUrl(): string {
  const rawUrl = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    DEFAULT_PUBLIC_SUPABASE_URL
  ).trim();
  return rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
}

export function getSupabaseServiceClient(): SupabaseClient | null {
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

/**
 * Generates a 16-char activation token formatted as ZP74-<S|P><M|Y|L>-XXXX-XXXX-XXXX-XXXX
 * along with its SHA-256 hex hash and masked hint. The raw key is never persisted in DB.
 */
export function generateLicenseKeyMaterials(planCode: string): {
  rawKey: string;
  keyHash: string;
  keyHint: string;
} {
  const upperPlan = planCode.trim().toUpperCase();
  const tierCode = upperPlan.startsWith('PROFESSIONAL_') ? 'P' : 'S';
  const durCode = upperPlan.endsWith('_LIFETIME')
    ? 'L'
    : upperPlan.endsWith('_YEARLY')
    ? 'Y'
    : 'M';

  const randomBytes = crypto.randomBytes(16);
  let token = '';
  for (let i = 0; i < 16; i += 1) {
    token += KEY_ALPHABET[randomBytes[i] & 31];
  }

  const rawKey = `ZP74-${tierCode}${durCode}-${token.slice(0, 4)}-${token.slice(4, 8)}-${token.slice(8, 12)}-${token.slice(12, 16)}`;
  const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
  const keyHint = `ZP74-${tierCode}${durCode}-****-****-****-${token.slice(12, 16)}`;

  return { rawKey, keyHash, keyHint };
}

function mapIssuedLicenseRow(
  row: AtomicIssuedLicenseRow,
  rawActivationKey: string | undefined,
  emailSent: boolean
): IssuedLicenseResponse {
  return {
    licenseId: row.license_id,
    reservationId: row.reservation_id ?? null,
    ownerUserId: null,
    email: row.owner_email,
    businessName: row.business_name || '',
    plan: row.plan,
    billingDuration: row.billing_period,
    planName: row.edition,
    licenseStatus: row.status,
    paymentStatus: 'paid',
    amountInr: row.amount_paid,
    amountPaise: row.amount_paise,
    licenseKeyHint: row.license_key_hint,
    purchasedAt: row.created_at,
    expiresAt: row.expires_at,
    paymentReference: row.payment_id,
    razorpayOrderId: row.razorpay_order_id,
    ...(rawActivationKey && !row.already_issued ? { activationKey: rawActivationKey } : {}),
    alreadyIssued: row.already_issued,
    emailSent,
  };
}

function deriveTierAndPeriodFromPlan(planCode: string): {
  tier: 'standard' | 'professional';
  period: 'monthly' | 'yearly' | 'lifetime';
  edition: string;
} {
  const upper = (planCode || '').trim().toUpperCase();
  const tier: 'standard' | 'professional' = upper.startsWith('PROFESSIONAL_')
    ? 'professional'
    : 'standard';
  const period: 'monthly' | 'yearly' | 'lifetime' = upper.endsWith('_LIFETIME')
    ? 'lifetime'
    : upper.endsWith('_YEARLY')
    ? 'yearly'
    : 'monthly';
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return { tier, period, edition: `${cap(tier)} ${cap(period)}` };
}

export async function upsertLiveLicensePayment(
  serviceClient: SupabaseClient,
  params: {
    licenseId: string | null;
    reservationId: string | null;
    email: string;
    businessName: string;
    plan: 'standard' | 'professional';
    billingPeriod: 'monthly' | 'yearly' | 'lifetime';
    amountInr: number;
    amountPaise: number;
    currency: string;
    paymentStatus: 'paid' | 'failed';
    orderId: string;
    paymentId: string | null;
    signature?: string | null;
    zPinHash: string;
    provider: string;
    idempotencyKey: string;
    failureReason?: string | null;
    payload?: Record<string, unknown>;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  let existingId: string | null = null;

  if (params.paymentId) {
    const { data: byPay } = await serviceClient
      .from('license_payments')
      .select('id, payment_status')
      .eq('payment_id', params.paymentId)
      .maybeSingle<{ id: string; payment_status: string }>();
    if (byPay?.id) {
      if (params.paymentStatus === 'failed' && (byPay.payment_status === 'paid' || byPay.payment_status === 'succeeded')) {
        return;
      }
      existingId = byPay.id;
    }
  }

  const rowPayload = {
    order_ref: params.orderId || params.paymentId || params.idempotencyKey,
    idempotency_key: params.idempotencyKey,
    provider: params.provider || 'razorpay',
    provider_order_id: params.orderId || null,
    provider_payment_id: params.paymentId || null,
    razorpay_order_id: params.orderId || null,
    payment_id: params.paymentId || null,
    razorpay_signature: params.signature || null,
    customer_email: params.email.trim().toLowerCase(),
    business_name: params.businessName || 'Customer',
    plan: params.plan,
    billing_period: params.billingPeriod,
    amount_paid: Math.max(0, Math.round(params.amountInr)),
    amount_paise: Math.max(0, Math.round(params.amountPaise)),
    currency: (params.currency || 'INR').toUpperCase(),
    payment_status: params.paymentStatus,
    z_pin_hash: params.zPinHash || 'reserved_pin',
    license_id: params.licenseId,
    reservation_id: params.reservationId,
    failure_reason: params.failureReason ? params.failureReason.slice(0, 500) : null,
    provider_payload: {
      ...(params.payload || {}),
      razorpay_order_id: params.orderId || null,
      razorpay_payment_id: params.paymentId || null,
      ...(params.signature ? { razorpay_signature: params.signature } : {}),
    },
    verified_at: params.paymentStatus === 'paid' ? nowIso : null,
  };

  if (existingId) {
    const { error: updErr } = await serviceClient
      .from('license_payments')
      .update(rowPayload)
      .eq('id', existingId);
    if (updErr) {
      throw new Error(`Failed to update license_payments: ${updErr.message}`);
    }
  } else {
    const { error: insErr } = await serviceClient.from('license_payments').insert(rowPayload);
    if (insErr?.code === '23505') {
      const retryPayload = {
        ...rowPayload,
        order_ref: `${rowPayload.order_ref}_${crypto.randomBytes(2).toString('hex')}`,
        idempotency_key: `${rowPayload.idempotency_key}_${crypto.randomBytes(2).toString('hex')}`,
      };
      const { error: retryErr } = await serviceClient
        .from('license_payments')
        .insert(retryPayload);
      if (retryErr) {
        throw new Error(`Failed to insert into license_payments: ${retryErr.message}`);
      }
    } else if (insErr) {
      throw new Error(`Failed to insert into license_payments: ${insErr.message}`);
    }
  }
}

export async function recordFailedPaymentAttempt(params: {
  orderId: string;
  paymentId?: string | null;
  signature?: string | null;
  reason: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const serviceClient = getSupabaseServiceClient();
  if (!serviceClient || !params.orderId) return;

  try {
    const { data: resRow } = await serviceClient
      .from('license_reservation')
      .select('id, email, business_name, plan, pin_hash, status, expected_amount_paise, currency, converted_license_id')
      .eq('razorpay_order_id', params.orderId)
      .maybeSingle<
        ReservationRow & {
          pin_hash: string;
        }
      >();

    if (resRow && resRow.status !== 'paid' && resRow.status !== 'converted' && !resRow.converted_license_id) {
      const { tier, period } = deriveTierAndPeriodFromPlan(resRow.plan);
      const amountPaise = Number(resRow.expected_amount_paise || 0);
      await upsertLiveLicensePayment(serviceClient, {
        licenseId: null,
        reservationId: resRow.id,
        email: resRow.email,
        businessName: resRow.business_name,
        plan: tier,
        billingPeriod: period,
        amountInr: Math.round(amountPaise / 100),
        amountPaise,
        currency: resRow.currency || 'INR',
        paymentStatus: 'failed',
        orderId: params.orderId,
        paymentId: params.paymentId || null,
        signature: params.signature || null,
        zPinHash: resRow.pin_hash,
        provider: 'razorpay',
        idempotencyKey: `fail_${params.orderId}_${params.paymentId || Date.now()}`,
        failureReason: params.reason,
        payload: params.metadata || {},
      });

      // Keep user's reservation in 'reserved' state so they can log in later to complete payment
      await serviceClient
        .from('license_reservation')
        .update({ status: 'reserved' })
        .eq('id', resRow.id)
        .in('status', ['pending_payment', 'failed']);

      await serviceClient.from('license_events').insert({
        reservation_id: resRow.id,
        actor_email: resRow.email.toLowerCase(),
        razorpay_order_id: params.orderId,
        payment_id: params.paymentId || null,
        event_type: 'payment_failed',
        event_details: { reason: params.reason.slice(0, 500), ...(params.metadata || {}) },
      });
      return;
    }

    // Fallback to RPC if reservation wasn't fetched
    const rpcRes = await serviceClient.rpc('zp_record_failed_payment', {
      p_razorpay_order_id: params.orderId,
      p_payment_id: params.paymentId || null,
      p_reason: params.reason.slice(0, 500),
      p_metadata: params.metadata || {},
      p_razorpay_signature: params.signature || null,
    });

    if (rpcRes.error && (rpcRes.error.code === 'PGRST202' || rpcRes.error.code === '42883')) {
      await serviceClient.rpc('zp_record_failed_payment', {
        p_razorpay_order_id: params.orderId,
        p_payment_id: params.paymentId || null,
        p_reason: params.reason.slice(0, 500),
        p_metadata: params.metadata || {},
      });
    }
  } catch (err) {
    console.error('Failed to log failed payment attempt:', err);
  }
}

/**
 * Shared atomic issuance routine used for both verified Razorpay payments and verified Rs 0 coupons.
 * Runs in one Postgres transaction (zp_issue_license_atomic) and sends email once via Resend.
 */
export async function issueLicenseAtomicAndEmail(params: {
  orderId: string;
  paymentId: string;
  signature?: string | null;
  amountPaise: number;
  currency: string;
  planCode: string;
  gateway: 'razorpay' | 'coupon_free_period';
  couponCode?: string | null;
  paymentMetadata?: Record<string, unknown>;
}): Promise<IssuedLicenseResponse> {
  const serviceClient = getSupabaseServiceClient();
  if (!serviceClient) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is missing or invalid on the server.');
  }

  const keyMaterials = generateLicenseKeyMaterials(params.planCode);

  // Idempotent guard if a license already exists for this payment_id
  const { data: existingByPayment } = await serviceClient
    .from('licenses')
    .select(
      'id, reservation_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, amount_paise, license_key_hint, created_at, expires_at, payment_id, razorpay_order_id'
    )
    .eq('payment_id', params.paymentId)
    .maybeSingle<{
      id: string;
      reservation_id: string | null;
      owner_email: string;
      business_name: string | null;
      plan: 'standard' | 'professional';
      billing_period: 'monthly' | 'yearly' | 'lifetime';
      edition: string;
      status: string;
      payment_status: string;
      amount_paid: number;
      amount_paise: number | null;
      license_key_hint: string | null;
      created_at: string | null;
      expires_at: string | null;
      payment_id: string | null;
      razorpay_order_id: string | null;
    }>();

  if (existingByPayment) {
    return mapIssuedLicenseRow(
      {
        license_id: existingByPayment.id,
        reservation_id: existingByPayment.reservation_id,
        owner_email: existingByPayment.owner_email,
        business_name: existingByPayment.business_name,
        plan: existingByPayment.plan,
        billing_period: existingByPayment.billing_period,
        edition: existingByPayment.edition,
        status: existingByPayment.status,
        payment_status: existingByPayment.payment_status,
        amount_paid: existingByPayment.amount_paid,
        amount_paise: existingByPayment.amount_paise ?? existingByPayment.amount_paid * 100,
        license_key_hint: existingByPayment.license_key_hint,
        created_at: existingByPayment.created_at,
        expires_at: existingByPayment.expires_at,
        payment_id: existingByPayment.payment_id,
        razorpay_order_id: existingByPayment.razorpay_order_id,
        already_issued: true,
      },
      undefined,
      false
    );
  }

  const { data: resRow, error: resLookupErr } = await serviceClient
    .from('license_reservation')
    .select('id, email, business_name, plan, status, pin_hash, razorpay_order_id, expected_amount_paise, currency, converted_license_id')
    .eq('razorpay_order_id', params.orderId)
    .maybeSingle<ReservationRow & { pin_hash: string }>();

  if (resLookupErr || !resRow) {
    throw new Error(resLookupErr?.message || `No matching reservation found for order ${params.orderId}.`);
  }

  // Idempotent guard if reservation was already converted
  if (resRow.converted_license_id) {
    const { data: existingLic } = await serviceClient
      .from('licenses')
      .select(
        'id, reservation_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, amount_paise, license_key_hint, created_at, expires_at, payment_id, razorpay_order_id'
      )
      .eq('id', resRow.converted_license_id)
      .maybeSingle<{
        id: string;
        reservation_id: string | null;
        owner_email: string;
        business_name: string | null;
        plan: 'standard' | 'professional';
        billing_period: 'monthly' | 'yearly' | 'lifetime';
        edition: string;
        status: string;
        payment_status: string;
        amount_paid: number;
        amount_paise: number | null;
        license_key_hint: string | null;
        created_at: string | null;
        expires_at: string | null;
        payment_id: string | null;
        razorpay_order_id: string | null;
      }>();

    if (existingLic) {
      return mapIssuedLicenseRow(
        {
          license_id: existingLic.id,
          reservation_id: existingLic.reservation_id,
          owner_email: existingLic.owner_email,
          business_name: existingLic.business_name,
          plan: existingLic.plan,
          billing_period: existingLic.billing_period,
          edition: existingLic.edition,
          status: existingLic.status,
          payment_status: existingLic.payment_status,
          amount_paid: existingLic.amount_paid,
          amount_paise: existingLic.amount_paise ?? existingLic.amount_paid * 100,
          license_key_hint: existingLic.license_key_hint,
          created_at: existingLic.created_at,
          expires_at: existingLic.expires_at,
          payment_id: existingLic.payment_id,
          razorpay_order_id: existingLic.razorpay_order_id,
          already_issued: true,
        },
        undefined,
        false
      );
    }
  }

  const { tier, period, edition } = deriveTierAndPeriodFromPlan(resRow.plan);
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  let expiresAtIso: string | null = null;
  if (period === 'yearly') {
    const exp = new Date(nowDate);
    exp.setFullYear(exp.getFullYear() + 1);
    expiresAtIso = exp.toISOString();
  } else if (period === 'monthly') {
    const exp = new Date(nowDate);
    exp.setMonth(exp.getMonth() + 1);
    expiresAtIso = exp.toISOString();
  }
  const amountInr = Math.round(params.amountPaise / 100);

  // 1. Insert license into public.licenses (raw license key is NEVER stored; SHA-256 hash only)
  const { data: insertedLic, error: licInsertErr } = await serviceClient
    .from('licenses')
    .insert({
      user_id: null,
      owner_user_id: null,
      owner_email: resRow.email.trim().toLowerCase(),
      business_name: resRow.business_name,
      license_key: null,
      license_key_hash: keyMaterials.keyHash,
      license_key_hint: keyMaterials.keyHint,
      idempotency_key: params.paymentId,
      edition,
      plan: tier,
      billing_period: period,
      license_status: 'pending_activation',
      status: 'pending_activation',
      amount_paid: amountInr,
      amount_paise: params.amountPaise,
      activated_at: null,
      expires_at: expiresAtIso,
      payment_id: params.paymentId,
      payment_reference: params.paymentId,
      razorpay_order_id: params.orderId,
      reservation_id: resRow.id,
      payment_status: 'paid',
      z_pin_hash: resRow.pin_hash,
      metadata: {
        ...(params.paymentMetadata || {}),
        gateway: params.gateway,
        razorpay_order_id: params.orderId,
        payment_id: params.paymentId,
        reservation_id: resRow.id,
      },
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select(
      'id, reservation_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, amount_paise, license_key_hint, created_at, expires_at, payment_id, razorpay_order_id'
    )
    .single<{
      id: string;
      reservation_id: string | null;
      owner_email: string;
      business_name: string | null;
      plan: 'standard' | 'professional';
      billing_period: 'monthly' | 'yearly' | 'lifetime';
      edition: string;
      status: string;
      payment_status: string;
      amount_paid: number;
      amount_paise: number | null;
      license_key_hint: string | null;
      created_at: string | null;
      expires_at: string | null;
      payment_id: string | null;
      razorpay_order_id: string | null;
    }>();

  if (licInsertErr?.code === '23505') {
    const { data: racedLic } = await serviceClient
      .from('licenses')
      .select(
        'id, reservation_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, amount_paise, license_key_hint, created_at, expires_at, payment_id, razorpay_order_id'
      )
      .eq('payment_id', params.paymentId)
      .maybeSingle<{
        id: string;
        reservation_id: string | null;
        owner_email: string;
        business_name: string | null;
        plan: 'standard' | 'professional';
        billing_period: 'monthly' | 'yearly' | 'lifetime';
        edition: string;
        status: string;
        payment_status: string;
        amount_paid: number;
        amount_paise: number | null;
        license_key_hint: string | null;
        created_at: string | null;
        expires_at: string | null;
        payment_id: string | null;
        razorpay_order_id: string | null;
      }>();

    if (racedLic) {
      return mapIssuedLicenseRow(
        {
          license_id: racedLic.id,
          reservation_id: racedLic.reservation_id,
          owner_email: racedLic.owner_email,
          business_name: racedLic.business_name,
          plan: racedLic.plan,
          billing_period: racedLic.billing_period,
          edition: racedLic.edition,
          status: racedLic.status,
          payment_status: racedLic.payment_status,
          amount_paid: racedLic.amount_paid,
          amount_paise: racedLic.amount_paise ?? racedLic.amount_paid * 100,
          license_key_hint: racedLic.license_key_hint,
          created_at: racedLic.created_at,
          expires_at: racedLic.expires_at,
          payment_id: racedLic.payment_id,
          razorpay_order_id: racedLic.razorpay_order_id,
          already_issued: true,
        },
        undefined,
        false
      );
    }
  }

  if (licInsertErr || !insertedLic) {
    throw new Error(licInsertErr?.message || 'Failed to insert license row into public.licenses.');
  }

  // 2. Record paid payment row in public.license_payments with razorpay_signature
  await upsertLiveLicensePayment(serviceClient, {
    licenseId: insertedLic.id,
    reservationId: resRow.id,
    email: resRow.email,
    businessName: resRow.business_name,
    plan: tier,
    billingPeriod: period,
    amountInr,
    amountPaise: params.amountPaise,
    currency: params.currency,
    paymentStatus: 'paid',
    orderId: params.orderId,
    paymentId: params.paymentId,
    signature: params.signature || null,
    zPinHash: resRow.pin_hash,
    provider: params.gateway,
    idempotencyKey: `rzp_${params.orderId}_${params.paymentId}`,
    payload: params.paymentMetadata || {},
  });

  // 3. Mark license_reservation as 'paid' and link converted_license_id
  const { error: resUpdErr } = await serviceClient
    .from('license_reservation')
    .update({
      status: 'paid',
      converted_license_id: insertedLic.id,
      converted_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', resRow.id);

  if (resUpdErr) {
    console.error('Failed to update license_reservation to paid:', resUpdErr.message);
  }

  // 4. Append payment_verified + license_issued events
  await serviceClient.from('license_events').insert([
    {
      license_id: insertedLic.id,
      reservation_id: resRow.id,
      actor_email: resRow.email.toLowerCase(),
      razorpay_order_id: params.orderId,
      payment_id: params.paymentId,
      event_type: 'payment_verified',
      event_details: {
        amount_paise: params.amountPaise,
        currency: params.currency,
        gateway: params.gateway,
      },
    },
    {
      license_id: insertedLic.id,
      reservation_id: resRow.id,
      actor_email: resRow.email.toLowerCase(),
      razorpay_order_id: params.orderId,
      payment_id: params.paymentId,
      event_type: 'license_issued',
      event_details: {
        plan: tier,
        billing_period: period,
        expires_at: expiresAtIso,
        key_hint: keyMaterials.keyHint,
      },
    },
  ]);

  const row: AtomicIssuedLicenseRow = {
    license_id: insertedLic.id,
    reservation_id: insertedLic.reservation_id,
    owner_email: insertedLic.owner_email,
    business_name: insertedLic.business_name,
    plan: insertedLic.plan,
    billing_period: insertedLic.billing_period,
    edition: insertedLic.edition,
    status: insertedLic.status,
    payment_status: insertedLic.payment_status,
    amount_paid: insertedLic.amount_paid,
    amount_paise: insertedLic.amount_paise ?? params.amountPaise,
    license_key_hint: insertedLic.license_key_hint,
    created_at: insertedLic.created_at,
    expires_at: insertedLic.expires_at,
    payment_id: insertedLic.payment_id,
    razorpay_order_id: insertedLic.razorpay_order_id,
    already_issued: false,
  };

  let emailSent = false;
  const emailResult = await sendLicenseIssuedEmail({
    toEmail: row.owner_email,
    businessName: row.business_name || '',
    planName: row.edition,
    billingDuration: row.billing_period,
    activationKey: keyMaterials.rawKey,
    expiresAt: row.expires_at,
    paymentId: params.paymentId,
  });
  emailSent = emailResult.sent;
  if (!emailResult.sent) {
    console.warn('Resend email delivery warning:', emailResult.error);
  }

  return mapIssuedLicenseRow(row, keyMaterials.rawKey, emailSent);
}

/**
 * Shared verification & license issuance entry point (callable from /api/razorpay/verify or future webhooks).
 * Accepts ONLY order_id, payment_id, signature — reads customer/plan/expected_amount strictly from DB.
 */
export async function verifyAndIssueLicenseFromRazorpay(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  skipSignatureCheck?: boolean;
}): Promise<IssueLicenseHandlerResult> {
  const orderId = params.orderId.trim();
  const paymentId = params.paymentId.trim();
  const signature = params.signature.trim();

  if (!orderId || !paymentId || (!params.skipSignatureCheck && !signature)) {
    return {
      statusCode: 400,
      body: {
        success: false,
        verified: false,
        error: 'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.',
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

  const creds = getRazorpayCredentials();
  if (!creds) {
    return {
      statusCode: 500,
      body: { success: false, verified: false, error: 'Razorpay credentials are not configured on server.' },
    };
  }

  const serviceClient = getSupabaseServiceClient();
  if (!serviceClient) {
    return {
      statusCode: 500,
      body: {
        success: false,
        verified: false,
        error: 'SUPABASE_SERVICE_ROLE_KEY is missing or invalid on the server.',
      },
    };
  }

  // 1. Find reservation strictly by razorpay_order_id
  const { data: reservation, error: reservationErr } = await serviceClient
    .from('license_reservation')
    .select('id, email, business_name, plan, status, razorpay_order_id, expected_amount_paise, currency, converted_license_id')
    .eq('razorpay_order_id', orderId)
    .maybeSingle<ReservationRow>();

  if (reservationErr) {
    return {
      statusCode: 500,
      body: { success: false, verified: false, error: 'Failed to look up payment reservation.' },
    };
  }

  if (!reservation) {
    return {
      statusCode: 404,
      body: {
        success: false,
        verified: false,
        error: 'No reservation found for this Razorpay order.',
      },
    };
  }

  // 2. Verify HMAC-SHA256 signature (order_id + "|" + payment_id) with timingSafeEqual
  if (!params.skipSignatureCheck) {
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
      await recordFailedPaymentAttempt({
        orderId,
        paymentId,
        signature,
        reason: 'Invalid Razorpay payment signature',
        metadata: { stage: 'signature_verification' },
      });
      return {
        statusCode: 400,
        body: {
          success: false,
          verified: false,
          error: 'Invalid Razorpay payment signature. Payment was not verified.',
        },
      };
    }
  }

  // 3. Idempotent guard BEFORE contacting Razorpay again: if already issued, return safely without raw key
  const { data: existingLicense } = await serviceClient
    .from('licenses')
    .select(
      'id, reservation_id, owner_email, business_name, plan, billing_period, edition, status, payment_status, amount_paid, amount_paise, license_key_hint, created_at, expires_at, payment_id, razorpay_order_id'
    )
    .eq('payment_id', paymentId)
    .maybeSingle<{
      id: string;
      reservation_id: string | null;
      owner_email: string;
      business_name: string | null;
      plan: 'standard' | 'professional';
      billing_period: 'monthly' | 'yearly' | 'lifetime';
      edition: string;
      status: string;
      payment_status: string;
      amount_paid: number;
      amount_paise: number | null;
      license_key_hint: string | null;
      created_at: string | null;
      expires_at: string | null;
      payment_id: string | null;
      razorpay_order_id: string | null;
    }>();

  if (existingLicense) {
    return {
      statusCode: 200,
      body: {
        success: true,
        verified: true,
        alreadyIssued: true,
        orderId,
        paymentId,
        message: 'License already issued for this payment. Your activation key was sent to your email.',
        license: mapIssuedLicenseRow(
          {
            license_id: existingLicense.id,
            reservation_id: existingLicense.reservation_id,
            owner_email: existingLicense.owner_email,
            business_name: existingLicense.business_name,
            plan: existingLicense.plan,
            billing_period: existingLicense.billing_period,
            edition: existingLicense.edition,
            status: existingLicense.status,
            payment_status: existingLicense.payment_status,
            amount_paid: existingLicense.amount_paid,
            amount_paise: existingLicense.amount_paise ?? existingLicense.amount_paid * 100,
            license_key_hint: existingLicense.license_key_hint,
            created_at: existingLicense.created_at,
            expires_at: existingLicense.expires_at,
            payment_id: existingLicense.payment_id,
            razorpay_order_id: existingLicense.razorpay_order_id,
            already_issued: true,
          },
          undefined,
          false
        ),
      },
    };
  }

  // 4. Re-confirm payment status, order binding, and amount directly from Razorpay's API
  try {
    const razorpay = new Razorpay({
      key_id: creds.keyId,
      key_secret: creds.keySecret,
    });

    let rzpPayment = (await razorpay.payments.fetch(paymentId)) as {
      id?: string;
      order_id?: string | null;
      status?: string;
      amount?: number | string;
      currency?: string;
      method?: string;
      error_description?: string | null;
      error_reason?: string | null;
    };

    if (!rzpPayment || rzpPayment.order_id !== orderId) {
      await recordFailedPaymentAttempt({
        orderId,
        paymentId,
        reason: 'Razorpay payment order_id mismatch',
        metadata: { fetched_order_id: rzpPayment?.order_id || null },
      });
      return {
        statusCode: 400,
        body: {
          success: false,
          verified: false,
          error: 'Payment does not belong to this order.',
        },
      };
    }

    const expectedAmountPaise = Number(reservation.expected_amount_paise);
    const expectedCurrency = (reservation.currency || 'INR').toUpperCase();
    const fetchedAmountPaise = Number(rzpPayment.amount);
    const fetchedCurrency = String(rzpPayment.currency || '').toUpperCase();

    if (
      !Number.isFinite(expectedAmountPaise) ||
      fetchedAmountPaise !== expectedAmountPaise ||
      fetchedCurrency !== expectedCurrency
    ) {
      await recordFailedPaymentAttempt({
        orderId,
        paymentId,
        reason: `Amount or currency mismatch (expected ${expectedAmountPaise} ${expectedCurrency}, got ${fetchedAmountPaise} ${fetchedCurrency})`,
        metadata: {
          expected_amount_paise: expectedAmountPaise,
          fetched_amount_paise: fetchedAmountPaise,
          fetched_currency: fetchedCurrency,
        },
      });
      return {
        statusCode: 400,
        body: {
          success: false,
          verified: false,
          error: 'Payment amount does not match the reservation order amount.',
        },
      };
    }

    if (rzpPayment.status === 'authorized') {
      rzpPayment = (await razorpay.payments.capture(
        paymentId,
        expectedAmountPaise,
        expectedCurrency
      )) as typeof rzpPayment;
    }

    if (rzpPayment.status !== 'captured') {
      const reason =
        rzpPayment.error_description ||
        rzpPayment.error_reason ||
        `Razorpay payment status is '${rzpPayment.status || 'unknown'}'`;
      await recordFailedPaymentAttempt({
        orderId,
        paymentId,
        reason,
        metadata: { rzp_status: rzpPayment.status || null },
      });
      return {
        statusCode: 400,
        body: {
          success: false,
          verified: false,
          error: `Payment was not captured (${rzpPayment.status || 'failed'}). You can retry payment safely.`,
        },
      };
    }

    // 5. Issue license in ONE atomic Postgres transaction + email via Resend
    const issued = await issueLicenseAtomicAndEmail({
      orderId,
      paymentId,
      signature: params.skipSignatureCheck ? null : signature,
      amountPaise: fetchedAmountPaise,
      currency: fetchedCurrency,
      planCode: reservation.plan,
      gateway: 'razorpay',
      paymentMetadata: {
        method: rzpPayment.method || null,
        rzp_status: rzpPayment.status,
      },
    });

    return {
      statusCode: 200,
      body: {
        success: true,
        verified: true,
        alreadyIssued: issued.alreadyIssued,
        emailSent: issued.emailSent,
        orderId,
        paymentId,
        ...(issued.alreadyIssued
          ? {
              message:
                'License already issued for this payment. Your activation key was sent to your email.',
            }
          : {}),
        license: issued,
      },
    };
  } catch (err: unknown) {
    console.error('License verification/issuance error:', err);
    return {
      statusCode: 500,
      body: {
        success: false,
        verified: false,
        orderId,
        paymentId,
        error:
          err instanceof Error
            ? `${err.message} (Reference Payment ID: ${paymentId})`
            : `Unable to verify payment and issue license. Reference Payment ID: ${paymentId}.`,
      },
    };
  }
}
