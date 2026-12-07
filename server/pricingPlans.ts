export type PaidPlanCode =
  | 'STANDARD_MONTHLY'
  | 'STANDARD_YEARLY'
  | 'STANDARD_LIFETIME'
  | 'PROFESSIONAL_MONTHLY'
  | 'PROFESSIONAL_YEARLY'
  | 'PROFESSIONAL_LIFETIME';

export interface ServerPlanSpec {
  code: PaidPlanCode;
  tier: 'standard' | 'professional';
  billingPeriod: 'monthly' | 'yearly' | 'lifetime';
  planName: string;
  amountInr: number;
  amountPaise: number;
  currency: 'INR';
}

export const SERVER_PLAN_SPECS: Readonly<Record<PaidPlanCode, ServerPlanSpec>> = Object.freeze({
  STANDARD_MONTHLY: {
    code: 'STANDARD_MONTHLY',
    tier: 'standard',
    billingPeriod: 'monthly',
    planName: 'Standard Monthly',
    amountInr: 499,
    amountPaise: 49900,
    currency: 'INR',
  },
  STANDARD_YEARLY: {
    code: 'STANDARD_YEARLY',
    tier: 'standard',
    billingPeriod: 'yearly',
    planName: 'Standard Yearly',
    amountInr: 4999,
    amountPaise: 499900,
    currency: 'INR',
  },
  STANDARD_LIFETIME: {
    code: 'STANDARD_LIFETIME',
    tier: 'standard',
    billingPeriod: 'lifetime',
    planName: 'Standard Lifetime',
    amountInr: 24999,
    amountPaise: 2499900,
    currency: 'INR',
  },
  PROFESSIONAL_MONTHLY: {
    code: 'PROFESSIONAL_MONTHLY',
    tier: 'professional',
    billingPeriod: 'monthly',
    planName: 'Professional Monthly',
    amountInr: 999,
    amountPaise: 99900,
    currency: 'INR',
  },
  PROFESSIONAL_YEARLY: {
    code: 'PROFESSIONAL_YEARLY',
    tier: 'professional',
    billingPeriod: 'yearly',
    planName: 'Professional Yearly',
    amountInr: 9999,
    amountPaise: 999900,
    currency: 'INR',
  },
  PROFESSIONAL_LIFETIME: {
    code: 'PROFESSIONAL_LIFETIME',
    tier: 'professional',
    billingPeriod: 'lifetime',
    planName: 'Professional Lifetime',
    amountInr: 49999,
    amountPaise: 4999900,
    currency: 'INR',
  },
});

const PLAN_ALIAS_MAP: Readonly<Record<string, PaidPlanCode>> = Object.freeze({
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

export function resolveServerPlanSpec(rawPlan: unknown): ServerPlanSpec | null {
  if (typeof rawPlan !== 'string') {
    return null;
  }
  const trimmed = rawPlan.trim();
  const upper = trimmed.replace(/-/g, '_').toUpperCase() as PaidPlanCode;
  if (SERVER_PLAN_SPECS[upper]) {
    return SERVER_PLAN_SPECS[upper];
  }
  const alias = PLAN_ALIAS_MAP[trimmed.toLowerCase()];
  if (alias && SERVER_PLAN_SPECS[alias]) {
    return SERVER_PLAN_SPECS[alias];
  }
  return null;
}

export const FOUNDING_COUPON_CODES = new Set<string>([
  'NGTD-3960',
  'ROTG-3579',
  '2958-GEIC',
  'HYNX-2059',
  'CORP-4020',
]);
