import crypto from 'node:crypto';
import { argon2id } from 'hash-wasm';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type Step1AllowedPlan =
  | 'EDUCATIONAL'
  | 'TEST_1_INR'
  | 'STANDARD_MONTHLY'
  | 'STANDARD_YEARLY'
  | 'STANDARD_LIFETIME'
  | 'PROFESSIONAL_MONTHLY'
  | 'PROFESSIONAL_YEARLY'
  | 'PROFESSIONAL_LIFETIME';

export interface SavedPurchaseSummary {
  purchaseId: string;
  email: string;
  businessName: string;
  plan: Step1AllowedPlan;
  status: string;
  expectedAmountPaise?: number;
  alreadyExists?: boolean;
  createdAt: string;
}

interface CompletedSubmissionEntry {
  email: string;
  businessName: string;
  plan: Step1AllowedPlan;
  data: SavedPurchaseSummary;
  expiresAt: number;
}

export interface Step1HandlerResult {
  statusCode: number;
  body: Record<string, unknown>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ZPIN_REGEX = /^\d{4,6}$/;
const IDEMPOTENCY_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

const SUBMISSION_TTL_MS = 15 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_STEP1_REQUESTS_PER_WINDOW = 20;

const inFlightStep1 = new Map<string, Promise<SavedPurchaseSummary>>();
const completedStep1 = new Map<string, CompletedSubmissionEntry>();
const step1RateMap = new Map<string, number[]>();
const test1InrReservationIds = new Set<string>();

export function markTest1InrReservation(purchaseId: string): void {
  if (purchaseId) {
    test1InrReservationIds.add(purchaseId);
  }
}

export function isTest1InrReservation(purchaseId: string | null | undefined): boolean {
  return Boolean(purchaseId && test1InrReservationIds.has(purchaseId));
}

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://blbaolnlzohguwqiyflg.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJsYmFvbG5sem9oZ3V3cWl5ZmxnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgxMjY2ODgsImV4cCI6MjA4MzcwMjY4OH0.nGCG_M3-m2hNnP8Nu0aftZ1Ug0OheU5GmbGNr-Iwxxg';

let cachedAnonClient: { url: string; key: string; client: SupabaseClient } | null = null;
let cachedServiceClient: { url: string; key: string; client: SupabaseClient } | null = null;

function decodeJwtRole(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return null;
    }
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as { role?: unknown };
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

function normalizeSupabaseAnonKey(rawKey: string, url: string): string {
  const cleaned = rawKey.trim().replace(/^["']|["']$/g, '');
  const jwtMatches = cleaned.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g);
  if (!jwtMatches || jwtMatches.length === 0) {
    return cleaned;
  }
  if (jwtMatches.length === 1) {
    return jwtMatches[0];
  }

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
        // Ignore non-JSON token segment
      }
    }
  }

  return jwtMatches[0];
}

function resolveStep1SupabaseConfig(): { url: string; anonKey: string } | null {
  const rawUrl = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    DEFAULT_PUBLIC_SUPABASE_URL
  ).trim();
  const url = rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');

  const rawKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    DEFAULT_PUBLIC_SUPABASE_ANON_KEY
  ).trim();

  const anonKey = normalizeSupabaseAnonKey(rawKey, url);
  if (!url || !anonKey) {
    return null;
  }

  if (decodeJwtRole(anonKey) === 'service_role') {
    return null;
  }

  return { url, anonKey };
}

export function isStep1StorageConfigured(): boolean {
  return Boolean(resolveStep1SupabaseConfig());
}

function getServerSupabaseAnonClient(): SupabaseClient | null {
  const config = resolveStep1SupabaseConfig();
  if (!config) {
    return null;
  }

  if (
    cachedAnonClient &&
    cachedAnonClient.url === config.url &&
    cachedAnonClient.key === config.anonKey
  ) {
    return cachedAnonClient.client;
  }

  const client = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  cachedAnonClient = { url: config.url, key: config.anonKey, client };
  return client;
}

function getServerSupabaseServiceClient(): SupabaseClient | null {
  const config = resolveStep1SupabaseConfig();
  const rawServiceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!config || !rawServiceKey) {
    return null;
  }

  const serviceKey = normalizeSupabaseAnonKey(rawServiceKey, config.url);
  if (decodeJwtRole(serviceKey) !== 'service_role') {
    return null;
  }

  if (
    cachedServiceClient &&
    cachedServiceClient.url === config.url &&
    cachedServiceClient.key === serviceKey
  ) {
    return cachedServiceClient.client;
  }

  const client = createClient(config.url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  cachedServiceClient = { url: config.url, key: serviceKey, client };
  return client;
}

function pruneExpiredCaches(now: number): void {
  for (const [key, entry] of completedStep1.entries()) {
    if (entry.expiresAt <= now) {
      completedStep1.delete(key);
    }
  }
  for (const [ip, timestamps] of step1RateMap.entries()) {
    const active = timestamps.filter((t) => now - t < RATE_WINDOW_MS);
    if (active.length === 0) {
      step1RateMap.delete(ip);
    } else {
      step1RateMap.set(ip, active);
    }
  }
}

function isStep1RateLimited(ip: string): boolean {
  const now = Date.now();
  pruneExpiredCaches(now);
  const timestamps = step1RateMap.get(ip) || [];
  if (timestamps.length >= MAX_STEP1_REQUESTS_PER_WINDOW) {
    return true;
  }
  timestamps.push(now);
  step1RateMap.set(ip, timestamps);
  return false;
}

const ALLOWED_STEP1_PLANS = new Set<Step1AllowedPlan>([
  'EDUCATIONAL',
  'TEST_1_INR',
  'STANDARD_MONTHLY',
  'STANDARD_YEARLY',
  'STANDARD_LIFETIME',
  'PROFESSIONAL_MONTHLY',
  'PROFESSIONAL_YEARLY',
  'PROFESSIONAL_LIFETIME',
]);

type DbReservationPlan = Exclude<Step1AllowedPlan, 'EDUCATIONAL'>;

const EXPECTED_AMOUNT_PAISE_BY_PLAN: Readonly<Record<DbReservationPlan, number>> = Object.freeze({
  TEST_1_INR: 100,
  STANDARD_MONTHLY: 49900,
  STANDARD_YEARLY: 499900,
  STANDARD_LIFETIME: 2499900,
  PROFESSIONAL_MONTHLY: 99900,
  PROFESSIONAL_YEARLY: 999900,
  PROFESSIONAL_LIFETIME: 4999900,
});

function normalizePlanInput(rawPlan: unknown): Step1AllowedPlan | null {
  if (typeof rawPlan !== 'string') {
    return null;
  }
  const normalized = rawPlan.trim().replace(/[\s-]+/g, '_').toUpperCase();
  if (ALLOWED_STEP1_PLANS.has(normalized as Step1AllowedPlan)) {
    return normalized as Step1AllowedPlan;
  }
  return null;
}

export async function processStep1CustomerDetails(
  rawBody: unknown,
  clientIp: string
): Promise<Step1HandlerResult> {
  if (isStep1RateLimited(clientIp || 'unknown')) {
    return {
      statusCode: 429,
      body: {
        error: 'Too many submissions from your connection. Please wait a few minutes and try again.',
      },
    };
  }

  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
    email?: unknown;
    businessName?: unknown;
    zPin?: unknown;
    plan?: unknown;
    idempotencyKey?: unknown;
  };

  const normalizedEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
    return {
      statusCode: 400,
      body: { error: 'Please enter a valid email address.' },
    };
  }

  const cleanBusinessName =
    typeof body.businessName === 'string'
      ? body.businessName.replace(/[\u0000-\u001F\u007F]/g, '').trim()
      : '';
  if (cleanBusinessName.length < 2 || cleanBusinessName.length > 140) {
    return {
      statusCode: 400,
      body: { error: 'Business name must be between 2 and 140 characters.' },
    };
  }

  const rawPin = typeof body.zPin === 'string' ? body.zPin.trim() : '';
  if (!ZPIN_REGEX.test(rawPin)) {
    return {
      statusCode: 400,
      body: { error: 'Security Z-PIN must be 4 to 6 numeric digits.' },
    };
  }

  const normalizedPlan = normalizePlanInput(body.plan);
  if (!normalizedPlan) {
    return {
      statusCode: 400,
      body: { error: 'Please select a valid license plan.' },
    };
  }

  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && IDEMPOTENCY_REGEX.test(body.idempotencyKey.trim())
      ? body.idempotencyKey.trim()
      : crypto.randomUUID();

  const now = Date.now();
  const existingCompleted = completedStep1.get(idempotencyKey);
  if (existingCompleted && existingCompleted.expiresAt > now) {
    if (
      existingCompleted.email !== normalizedEmail ||
      existingCompleted.businessName !== cleanBusinessName ||
      existingCompleted.plan !== normalizedPlan
    ) {
      return {
        statusCode: 409,
        body: {
          error:
            'This checkout session key was already submitted with different details. Please edit and retry.',
        },
      };
    }
    return {
      statusCode: 200,
      body: {
        success: true,
        deduplicated: true,
        purchase: existingCompleted.data,
      },
    };
  }

  const anonClient = getServerSupabaseAnonClient();
  if (!anonClient) {
    return {
      statusCode: 500,
      body: {
        error: 'Supabase public URL or anon key configuration is missing or invalid on the server.',
      },
    };
  }

  const activePromise = inFlightStep1.get(idempotencyKey);
  if (activePromise) {
    try {
      const saved = await activePromise;
      return {
        statusCode: 200,
        body: {
          success: true,
          deduplicated: true,
          purchase: saved,
        },
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to save customer details.';
      return { statusCode: 500, body: { error: message } };
    }
  }

  const saveTask = (async (): Promise<SavedPurchaseSummary> => {
    const dbPlan: DbReservationPlan =
      normalizedPlan === 'EDUCATIONAL' ? 'STANDARD_MONTHLY' : normalizedPlan;
    const expectedAmountPaise = EXPECTED_AMOUNT_PAISE_BY_PLAN[dbPlan];
    const serviceClient = getServerSupabaseServiceClient();
    const rpcClient = serviceClient || anonClient;

    type Step1RpcRow = {
      purchase_id?: string;
      email?: string;
      business_name?: string;
      plan?: string;
      status?: string;
      expected_amount_paise?: number;
      already_exists?: boolean;
      created_at?: string;
    };

    const runStep1Rpc = async (targetPlan: DbReservationPlan) => {
      const primaryRes = await rpcClient.rpc('zp_create_reservation_step1', {
        p_email: normalizedEmail,
        p_business_name: cleanBusinessName,
        p_raw_pin: rawPin,
        p_plan: targetPlan,
      });

      if (
        primaryRes.error &&
        (primaryRes.error.code === 'PGRST202' || primaryRes.error.code === '42883')
      ) {
        const pinHash = await argon2id({
          password: rawPin,
          salt: crypto.randomBytes(16),
          parallelism: 1,
          iterations: 3,
          memorySize: 65536,
          hashLength: 32,
          outputType: 'encoded',
        });

        const fallbackRes = await rpcClient.rpc('create_license_purchase_step1', {
          p_email: normalizedEmail,
          p_business_name: cleanBusinessName,
          p_pin_hash: pinHash,
          p_plan: targetPlan,
        });
        return {
          error: fallbackRes.error,
          row: (Array.isArray(fallbackRes.data) ? fallbackRes.data[0] : fallbackRes.data) as
            | Step1RpcRow
            | null
            | undefined,
        };
      }

      return {
        error: primaryRes.error,
        row: (Array.isArray(primaryRes.data) ? primaryRes.data[0] : primaryRes.data) as
          | Step1RpcRow
          | null
          | undefined,
      };
    };

    let result = await runStep1Rpc(dbPlan);
    let usedTest1Fallback = false;

    // If the remote DB hasn't run 20261207_final_license_architecture.sql yet, TEST_1_INR
    // raises 22023/23514 on the older plan check; store under STANDARD_MONTHLY and track 100 paise in-memory.
    if (
      normalizedPlan === 'TEST_1_INR' &&
      result.error &&
      (result.error.code === '22023' ||
        result.error.code === '23514' ||
        (result.error.message || '').toLowerCase().includes('invalid license plan'))
    ) {
      result = await runStep1Rpc('STANDARD_MONTHLY');
      usedTest1Fallback = !result.error;
    }

    const { error: rpcError, row } = result;

    if (rpcError || !row || !row.purchase_id) {
      console.error(
        'Supabase reservation step1 RPC failed:',
        rpcError?.code || 'unknown_error',
        rpcError?.message || ''
      );
      if (rpcError?.code === 'PGRST202' || rpcError?.code === '42883' || rpcError?.code === '23514') {
        throw new Error(
          'Database reservation schema or RPC needs the updated SQL migration (supabase/migrations/20261207_final_license_architecture.sql). Please run it in your Supabase SQL Editor.'
        );
      }
      throw new Error('Unable to save reservation details right now. Please try again.');
    }

    if (normalizedPlan === 'TEST_1_INR') {
      markTest1InrReservation(row.purchase_id);
    }

    if (
      serviceClient &&
      !usedTest1Fallback &&
      row.expected_amount_paise !== expectedAmountPaise
    ) {
      try {
        await serviceClient
          .from('license_reservation')
          .update({ expected_amount_paise: expectedAmountPaise })
          .eq('id', row.purchase_id);
      } catch (syncErr) {
        console.error('Non-fatal service-role expected_amount_paise sync warning:', syncErr);
      }
    }

    const alreadyExists = Boolean(row.already_exists);
    const returnedPlan =
      normalizedPlan === 'EDUCATIONAL' || normalizedPlan === 'TEST_1_INR'
        ? normalizedPlan
        : normalizePlanInput(row.plan) || normalizedPlan;

    const summary: SavedPurchaseSummary = {
      purchaseId: row.purchase_id,
      email: row.email || normalizedEmail,
      businessName: row.business_name || cleanBusinessName,
      plan: returnedPlan,
      status: row.status || 'reserved',
      expectedAmountPaise:
        normalizedPlan === 'TEST_1_INR'
          ? 100
          : typeof row.expected_amount_paise === 'number'
          ? row.expected_amount_paise
          : expectedAmountPaise,
      alreadyExists,
      createdAt: row.created_at || new Date().toISOString(),
    };

    completedStep1.set(idempotencyKey, {
      email: normalizedEmail,
      businessName: cleanBusinessName,
      plan: returnedPlan,
      data: summary,
      expiresAt: Date.now() + SUBMISSION_TTL_MS,
    });

    return summary;
  })();

  inFlightStep1.set(idempotencyKey, saveTask);

  try {
    const saved = await saveTask;
    return {
      statusCode: saved.alreadyExists ? 200 : 201,
      body: {
        success: true,
        alreadyExists: saved.alreadyExists,
        purchase: saved,
      },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to save customer details.';
    return { statusCode: 500, body: { error: message } };
  } finally {
    inFlightStep1.delete(idempotencyKey);
  }
}
