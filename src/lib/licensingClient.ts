import { supabase, type AccountLicenseSummary } from './supabase';

export type Step1PurchasePlan =
  | 'EDUCATIONAL'
  | 'TEST_1_INR'
  | 'STANDARD_MONTHLY'
  | 'STANDARD_YEARLY'
  | 'STANDARD_LIFETIME'
  | 'PROFESSIONAL_MONTHLY'
  | 'PROFESSIONAL_YEARLY'
  | 'PROFESSIONAL_LIFETIME';

const STEP1_PLAN_BY_SELECTION_ID: Record<string, Step1PurchasePlan> = {
  educational: 'EDUCATIONAL',
  'educational-free': 'EDUCATIONAL',
  EDUCATIONAL: 'EDUCATIONAL',
  'test-1-inr': 'TEST_1_INR',
  test_1_inr: 'TEST_1_INR',
  TEST_1_INR: 'TEST_1_INR',
  'standard-monthly': 'STANDARD_MONTHLY',
  standard_monthly: 'STANDARD_MONTHLY',
  STANDARD_MONTHLY: 'STANDARD_MONTHLY',
  'standard-yearly': 'STANDARD_YEARLY',
  standard_yearly: 'STANDARD_YEARLY',
  STANDARD_YEARLY: 'STANDARD_YEARLY',
  'standard-lifetime': 'STANDARD_LIFETIME',
  standard_lifetime: 'STANDARD_LIFETIME',
  STANDARD_LIFETIME: 'STANDARD_LIFETIME',
  'professional-monthly': 'PROFESSIONAL_MONTHLY',
  professional_monthly: 'PROFESSIONAL_MONTHLY',
  PROFESSIONAL_MONTHLY: 'PROFESSIONAL_MONTHLY',
  'professional-yearly': 'PROFESSIONAL_YEARLY',
  professional_yearly: 'PROFESSIONAL_YEARLY',
  PROFESSIONAL_YEARLY: 'PROFESSIONAL_YEARLY',
  'professional-lifetime': 'PROFESSIONAL_LIFETIME',
  professional_lifetime: 'PROFESSIONAL_LIFETIME',
  PROFESSIONAL_LIFETIME: 'PROFESSIONAL_LIFETIME',
  standard: 'STANDARD_YEARLY',
  monthly: 'PROFESSIONAL_MONTHLY',
  yearly: 'PROFESSIONAL_YEARLY',
  lifetime: 'PROFESSIONAL_LIFETIME',
};

export function resolveStep1PurchasePlan(planId: string): Step1PurchasePlan {
  const normalized = planId.trim().toLowerCase();
  const mapped = STEP1_PLAN_BY_SELECTION_ID[normalized] || STEP1_PLAN_BY_SELECTION_ID[planId.trim()];
  if (!mapped) {
    throw new Error('Selected license plan is invalid.');
  }
  return mapped;
}

export interface Step1PurchaseRecord {
  purchaseId: string;
  email: string;
  businessName: string;
  plan: Step1PurchasePlan;
  status: string;
  alreadyExists?: boolean;
  createdAt: string;
}

export async function savePurchaseCustomerDetails(payload: {
  email: string;
  businessName: string;
  zPin: string;
  plan: string;
  idempotencyKey: string;
}): Promise<Step1PurchaseRecord> {
  const validatedPlan = resolveStep1PurchasePlan(payload.plan);
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch('/api/license-purchases/step1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: payload.email.trim().toLowerCase(),
        businessName: payload.businessName.trim(),
        zPin: payload.zPin.trim(),
        plan: validatedPlan,
        idempotencyKey: payload.idempotencyKey,
      }),
    });

    const text = await response.text();
    let parsed: { success?: boolean; error?: string; purchase?: Step1PurchaseRecord };
    try {
      parsed = JSON.parse(text) as {
        success?: boolean;
        error?: string;
        purchase?: Step1PurchaseRecord;
      };
    } catch {
      if (text.includes('Starting Server...') || text.includes('warmup_start_time')) {
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          continue;
        }
        throw new Error('The backend server is still starting up. Please wait a few seconds and try again.');
      }
      if (text.trimStart().startsWith('<')) {
        throw new Error(
          'This preview URL is serving static HTML instead of the backend API (/api/license-purchases/step1). Please test on the Development App URL or a deployment with Node/serverless /api routes enabled.'
        );
      }
      throw new Error(
        `Backend returned an unexpected non-JSON response (HTTP ${response.status}).`
      );
    }

    if (!response.ok || !parsed.purchase) {
      throw new Error(parsed.error || 'Unable to save customer details. Please try again.');
    }

    return parsed.purchase;
  }

  throw new Error('Unable to reach backend server. Please try again.');
}

export interface IssuedLicenseDelivery {
  licenseId: string;
  ownerUserId: string | null;
  email: string;
  businessName: string;
  plan: 'standard' | 'professional';
  billingDuration: 'monthly' | 'yearly' | 'lifetime';
  planName: string;
  licenseStatus: string;
  paymentStatus: string;
  amountInr: number;
  licenseKeyHint: string | null;
  purchasedAt: string | null;
  expiresAt: string | null;
  paymentReference: string | null;
  activationKey?: string;
  alreadyIssued?: boolean;
}

interface PlanSpec {
  tier: 'standard' | 'professional';
  duration: 'monthly' | 'yearly' | 'lifetime';
  name: string;
  amountInr: number;
}

const PLAN_SPECS: Record<string, PlanSpec> = {
  educational: { tier: 'standard', duration: 'monthly', name: 'Educational (Free)', amountInr: 0 },
  EDUCATIONAL: { tier: 'standard', duration: 'monthly', name: 'Educational (Free)', amountInr: 0 },
  'test-1-inr': { tier: 'standard', duration: 'monthly', name: 'Live Payment Test (₹1)', amountInr: 1 },
  TEST_1_INR: { tier: 'standard', duration: 'monthly', name: 'Live Payment Test (₹1)', amountInr: 1 },
  'standard-monthly': { tier: 'standard', duration: 'monthly', name: 'Standard Monthly', amountInr: 499 },
  'standard-yearly': { tier: 'standard', duration: 'yearly', name: 'Standard Yearly', amountInr: 4999 },
  'standard-lifetime': { tier: 'standard', duration: 'lifetime', name: 'Standard Lifetime', amountInr: 24999 },
  'professional-monthly': { tier: 'professional', duration: 'monthly', name: 'Professional Monthly', amountInr: 999 },
  'professional-yearly': { tier: 'professional', duration: 'yearly', name: 'Professional Yearly', amountInr: 9999 },
  'professional-lifetime': { tier: 'professional', duration: 'lifetime', name: 'Professional Lifetime', amountInr: 49999 },
  STANDARD_MONTHLY: { tier: 'standard', duration: 'monthly', name: 'Standard Monthly', amountInr: 499 },
  STANDARD_YEARLY: { tier: 'standard', duration: 'yearly', name: 'Standard Yearly', amountInr: 4999 },
  STANDARD_LIFETIME: { tier: 'standard', duration: 'lifetime', name: 'Standard Lifetime', amountInr: 24999 },
  PROFESSIONAL_MONTHLY: { tier: 'professional', duration: 'monthly', name: 'Professional Monthly', amountInr: 999 },
  PROFESSIONAL_YEARLY: { tier: 'professional', duration: 'yearly', name: 'Professional Yearly', amountInr: 9999 },
  PROFESSIONAL_LIFETIME: { tier: 'professional', duration: 'lifetime', name: 'Professional Lifetime', amountInr: 49999 },
  standard: { tier: 'standard', duration: 'yearly', name: 'Standard Yearly', amountInr: 4999 },
  monthly: { tier: 'professional', duration: 'monthly', name: 'Professional Monthly', amountInr: 999 },
  yearly: { tier: 'professional', duration: 'yearly', name: 'Professional Yearly', amountInr: 9999 },
  lifetime: { tier: 'professional', duration: 'lifetime', name: 'Professional Lifetime', amountInr: 49999 },
};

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
  is_currently_valid?: boolean;
}

const issuedSessionCache = new Map<string, IssuedLicenseDelivery>();

function formatRpcErrorMessage(error: { code?: string; message?: string } | null, fallback: string): string {
  if (!error) return fallback;
  const code = error.code || '';
  const msg = error.message || '';
  if (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.toLowerCase().includes('could not find the function')
  ) {
    return 'Database licensing RPC functions are not installed yet. Run the SQL migration script in your Supabase SQL Editor and retry.';
  }
  return msg || fallback;
}

function mapIssuedRow(row: RpcLicenseRow): IssuedLicenseDelivery {
  return {
    licenseId: row.license_id,
    ownerUserId: row.owner_user_id ?? null,
    email: row.owner_email,
    businessName: row.business_name || '',
    plan: row.plan,
    billingDuration: row.billing_period,
    planName: row.edition,
    licenseStatus: row.status,
    paymentStatus: row.payment_status,
    amountInr: row.amount_paid,
    licenseKeyHint: row.license_key_hint,
    purchasedAt: row.created_at,
    expiresAt: row.expires_at,
    paymentReference: row.payment_reference ?? null,
    ...(row.activation_key ? { activationKey: row.activation_key } : {}),
    ...(typeof row.already_issued === 'boolean' ? { alreadyIssued: row.already_issued } : {}),
  };
}

function mapSummaryRow(row: RpcLicenseRow): AccountLicenseSummary {
  return {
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
  };
}

export async function issueLicenseDirectly(payload: {
  planId: string;
  email: string;
  businessName: string;
  zPin: string;
  idempotencyKey: string;
}): Promise<IssuedLicenseDelivery> {
  const cached = issuedSessionCache.get(payload.idempotencyKey);
  if (cached) {
    return cached;
  }

  const plan = PLAN_SPECS[payload.planId.trim()] || PLAN_SPECS[payload.planId.trim().toLowerCase()];
  if (!plan) {
    throw new Error('Selected license plan is invalid.');
  }

  const cleanEmail = payload.email.trim().toLowerCase();
  const cleanBusiness = payload.businessName.trim();
  const cleanPin = payload.zPin.trim();

  const { data, error } = await supabase.rpc('zp_issue_license_anon', {
    p_plan: plan.tier,
    p_billing_period: plan.duration,
    p_email: cleanEmail,
    p_business_name: cleanBusiness,
    p_z_pin: cleanPin,
    p_idempotency_key: payload.idempotencyKey,
  });

  if (error) {
    throw new Error(formatRpcErrorMessage(error, 'Unable to issue license key.'));
  }

  const row = (Array.isArray(data) ? data[0] : data) as RpcLicenseRow | undefined;
  if (!row || !row.license_id) {
    throw new Error('License issuance completed without a valid license record.');
  }

  const mapped = mapIssuedRow(row);
  if (mapped.activationKey) {
    issuedSessionCache.set(payload.idempotencyKey, mapped);
  }
  return mapped;
}

export async function fetchAccountLicenseSummaries(payload: {
  email: string;
  zPin: string;
}): Promise<{ success: boolean; licenses: AccountLicenseSummary[]; error?: string }> {
  try {
    const cleanEmail = payload.email.trim().toLowerCase();
    const cleanPin = payload.zPin.trim();

    const { data, error } = await supabase.rpc('zp_get_account_licenses_anon', {
      p_email: cleanEmail,
      p_z_pin: cleanPin,
    });

    if (error) {
      return {
        success: false,
        licenses: [],
        error: formatRpcErrorMessage(error, 'Unable to verify account credentials.'),
      };
    }

    const rows = (Array.isArray(data) ? data : []) as RpcLicenseRow[];
    return {
      success: true,
      licenses: rows.map(mapSummaryRow),
    };
  } catch (err: unknown) {
    return {
      success: false,
      licenses: [],
      error: err instanceof Error ? err.message : 'Unable to connect to Supabase licensing RPC.',
    };
  }
}

export async function renewAccountLicenseDirectly(payload: {
  email: string;
  zPin: string;
  licenseId: string;
}): Promise<IssuedLicenseDelivery> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const cleanPin = payload.zPin.trim();

  const { data, error } = await supabase.rpc('zp_renew_license_anon', {
    p_email: cleanEmail,
    p_z_pin: cleanPin,
    p_license_id: payload.licenseId,
  });

  if (error) {
    throw new Error(formatRpcErrorMessage(error, 'Unable to renew license.'));
  }

  const row = (Array.isArray(data) ? data[0] : data) as RpcLicenseRow | undefined;
  if (!row || !row.license_id) {
    throw new Error('License renewal completed without a valid license record.');
  }

  return mapIssuedRow(row);
}

export interface ReservedAccountPurchase {
  purchaseId: string;
  email: string;
  businessName: string;
  plan: Step1PurchasePlan;
  planName: string;
  status: string;
  expectedAmountPaise: number | null;
  razorpayOrderId: string | null;
  createdAt: string;
}

export async function loginCustomerAccount(payload: {
  email: string;
  zPin: string;
}): Promise<{
  success: boolean;
  licenses: AccountLicenseSummary[];
  pendingReservations: ReservedAccountPurchase[];
  error?: string;
}> {
  try {
    const response = await fetch('/api/account/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: payload.email.trim().toLowerCase(),
        zPin: payload.zPin.trim(),
      }),
    });

    const text = await response.text();
    let parsed: {
      success?: boolean;
      licenses?: AccountLicenseSummary[];
      pendingReservations?: ReservedAccountPurchase[];
      error?: string;
    };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      return await fallbackAnonAccountLookup(payload);
    }

    if (!response.ok || !parsed.success) {
      return {
        success: false,
        licenses: [],
        pendingReservations: [],
        error: parsed.error || 'Invalid email address or Security Z-PIN.',
      };
    }

    return {
      success: true,
      licenses: parsed.licenses || [],
      pendingReservations: parsed.pendingReservations || [],
    };
  } catch {
    return await fallbackAnonAccountLookup(payload);
  }
}

async function fallbackAnonAccountLookup(payload: {
  email: string;
  zPin: string;
}): Promise<{
  success: boolean;
  licenses: AccountLicenseSummary[];
  pendingReservations: ReservedAccountPurchase[];
  error?: string;
}> {
  const paidResult = await fetchAccountLicenseSummaries(payload);
  return {
    success: paidResult.success,
    licenses: paidResult.licenses,
    pendingReservations: [],
    error: paidResult.error,
  };
}

export async function verifyLicenseAccessWithKey(payload: {
  email: string;
  licenseKey: string;
}): Promise<{
  success: boolean;
  authorized: boolean;
  license?: AccountLicenseSummary;
  error?: string;
}> {
  try {
    const response = await fetch('/api/licenses/verify-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: payload.email.trim().toLowerCase(),
        licenseKey: payload.licenseKey.trim().toUpperCase(),
      }),
    });

    const text = await response.text();
    const parsed = JSON.parse(text) as {
      success?: boolean;
      authorized?: boolean;
      license?: AccountLicenseSummary;
      error?: string;
    };

    if (!response.ok || !parsed.authorized || !parsed.license) {
      return {
        success: false,
        authorized: false,
        error: parsed.error || 'No paid license matches this email address and license key.',
      };
    }

    return {
      success: true,
      authorized: true,
      license: parsed.license,
    };
  } catch (err: unknown) {
    return {
      success: false,
      authorized: false,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to verify license key right now. Please try again.',
    };
  }
}
