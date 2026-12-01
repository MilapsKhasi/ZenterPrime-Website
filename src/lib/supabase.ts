import { createClient } from '@supabase/supabase-js';

declare const __SUPABASE_URL_OVERRIDE__: string | undefined;
declare const __SUPABASE_ANON_KEY_OVERRIDE__: string | undefined;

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
  if (targetRef && typeof atob === 'function') {
    for (const token of jwtMatches) {
      try {
        const payloadB64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(atob(payloadB64));
        if (typeof payload?.ref === 'string' && payload.ref.toLowerCase() === targetRef) {
          return token;
        }
      } catch {
        // Ignore non-JSON token segment
      }
    }
  }

  return jwtMatches[0];
}

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://blbaolnlzohguwqiyflg.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJsYmFvbG5sem9oZ3V3cWl5ZmxnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgxMjY2ODgsImV4cCI6MjA4MzcwMjY4OH0.nGCG_M3-m2hNnP8Nu0aftZ1Ug0OheU5GmbGNr-Iwxxg';

const envMeta = (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env) || {};
const rawUrl = (
  envMeta.VITE_SUPABASE_URL ||
  (typeof __SUPABASE_URL_OVERRIDE__ !== 'undefined' ? __SUPABASE_URL_OVERRIDE__ : '') ||
  DEFAULT_PUBLIC_SUPABASE_URL
).trim();
const supabaseUrl = rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');

const rawAnonKey = (
  envMeta.VITE_SUPABASE_ANON_KEY ||
  (typeof __SUPABASE_ANON_KEY_OVERRIDE__ !== 'undefined' ? __SUPABASE_ANON_KEY_OVERRIDE__ : '') ||
  DEFAULT_PUBLIC_SUPABASE_ANON_KEY
).trim();
const supabaseAnonKey = normalizeSupabaseAnonKey(rawAnonKey, supabaseUrl);

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export interface AccountLicenseSummary {
  licenseId: string;
  ownerUserId: string | null;
  email: string;
  businessName: string | null;
  plan: 'standard' | 'professional';
  billingDuration: 'monthly' | 'yearly' | 'lifetime';
  planName: string;
  licenseStatus: 'pending_activation' | 'active' | 'expired' | 'revoked' | string;
  paymentStatus: string;
  amountInr: number;
  licenseKeyHint: string | null;
  purchasedAt: string | null;
  activatedAt: string | null;
  expiresAt: string | null;
  isCurrentlyValid?: boolean;
  alreadyActivated?: boolean;
}

const LICENSE_MEMORY_CACHE_KEY = 'zenterprime_account_license_cache';

/**
 * Clears any account-specific license authorization cache when switching accounts or signing out.
 */
export function clearLocalAccountLicenseCache(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(LICENSE_MEMORY_CACHE_KEY);
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LICENSE_MEMORY_CACHE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

/**
 * Authenticated application-side RPC: atomically claims & binds an activation key to auth.uid()
 */
export async function activateLicenseWithKey(licenseKey: string) {
  const { data, error } = await supabase.rpc('activate_license_with_key', {
    p_license_key: licenseKey,
  });
  if (error) {
    return { success: false as const, error: error.message };
  }
  const row = Array.isArray(data) ? data[0] : data;
  return { success: true as const, license: row };
}

/**
 * Authenticated application-side RPC: automatically retrieves licenses bound to auth.uid() on login
 */
export async function getMyAccountLicenses() {
  const { data, error } = await supabase.rpc('get_my_account_licenses');
  if (error) {
    return { success: false as const, licenses: [], error: error.message };
  }
  return { success: true as const, licenses: data || [] };
}

/**
 * Fetches authoritative PostgreSQL server time via public.get_server_time RPC
 * and compensates for half round-trip network latency using monotonic performance.now().
 */
export async function fetchSupabaseServerTimeMs(): Promise<{
  success: boolean;
  serverTimeMs?: number;
  error?: string;
}> {
  try {
    const reqStartPerf = performance.now();
    const { data, error } = await supabase.rpc('get_server_time');
    const reqEndPerf = performance.now();

    if (error) {
      return { success: false, error: error.message };
    }

    if (typeof data !== 'string' && typeof data !== 'number') {
      return { success: false, error: 'Invalid server timestamp response' };
    }

    const parsedMs = typeof data === 'number' ? data : Date.parse(data);
    if (!Number.isFinite(parsedMs)) {
      return { success: false, error: 'Unable to parse server timestamp' };
    }

    const halfRttMs = Math.max(0, (reqEndPerf - reqStartPerf) / 2);
    return {
      success: true,
      serverTimeMs: Math.round(parsedMs + halfRttMs),
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to fetch Supabase server time',
    };
  }
}
