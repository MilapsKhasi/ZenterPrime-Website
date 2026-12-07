import type { PlanDetails } from '../components/PricingSection';
import { supabase } from './supabase';

export type FoundingCustomerPosition = 1 | 2 | 3 | 4 | 5;

export interface CouponThemeTokens {
  label: string;
  surfaceClass: string;
  borderClass: string;
  headingClass: string;
  bodyClass: string;
  accentBadgeClass: string;
  accentTextClass: string;
  dividerClass: string;
}

export interface VerifiedCouponRecord {
  readonly code: string;
  readonly position: FoundingCustomerPosition;
  readonly positionLabel: '1st' | '2nd' | '3rd' | '4th' | '5th';
  readonly bannerTitle: string;
  readonly status: 'AVAILABLE' | 'REDEEMED';
}

export interface CouponBenefitSummary {
  isEligible: boolean;
  headline: string;
  detail: string;
  dueNowFormatted: string;
  dueNowAmount: number;
  regularPriceFormatted: string;
}

interface InternalCouponDefinition {
  readonly code: string;
  readonly position: FoundingCustomerPosition;
  readonly positionLabel: '1st' | '2nd' | '3rd' | '4th' | '5th';
}

const FOUNDING_COUPONS: Readonly<Record<string, InternalCouponDefinition>> = Object.freeze({
  'NGTD-3960': Object.freeze({ code: 'NGTD-3960', position: 1, positionLabel: '1st' }),
  'ROTG-3579': Object.freeze({ code: 'ROTG-3579', position: 2, positionLabel: '2nd' }),
  '2958-GEIC': Object.freeze({ code: '2958-GEIC', position: 3, positionLabel: '3rd' }),
  'HYNX-2059': Object.freeze({ code: 'HYNX-2059', position: 4, positionLabel: '4th' }),
  'CORP-4020': Object.freeze({ code: 'CORP-4020', position: 5, positionLabel: '5th' }),
});

const THEME_BY_POSITION: Readonly<Record<FoundingCustomerPosition, CouponThemeTokens>> = Object.freeze({
  1: Object.freeze({
    label: 'Teal / Cyan',
    surfaceClass: 'bg-[#ECFEFF]',
    borderClass: 'border-[#67E8F9]',
    headingClass: 'text-[#0E7490]',
    bodyClass: 'text-[#155E75]',
    accentBadgeClass: 'bg-[#CFFAFE] text-[#0E7490] border border-[#A5F3FC]',
    accentTextClass: 'text-[#0891B2]',
    dividerClass: 'border-[#A5F3FC]',
  }),
  2: Object.freeze({
    label: 'Green',
    surfaceClass: 'bg-[#ECFDF5]',
    borderClass: 'border-[#86EFAC]',
    headingClass: 'text-[#166534]',
    bodyClass: 'text-[#14532D]',
    accentBadgeClass: 'bg-[#DCFCE7] text-[#166534] border border-[#BBF7D0]',
    accentTextClass: 'text-[#15803D]',
    dividerClass: 'border-[#BBF7D0]',
  }),
  3: Object.freeze({
    label: 'Lavender / Purple',
    surfaceClass: 'bg-[#F5F3FF]',
    borderClass: 'border-[#C4B5FD]',
    headingClass: 'text-[#6D28D9]',
    bodyClass: 'text-[#4C1D95]',
    accentBadgeClass: 'bg-[#EDE9FE] text-[#6D28D9] border border-[#DDD6FE]',
    accentTextClass: 'text-[#7C3AED]',
    dividerClass: 'border-[#DDD6FE]',
  }),
  4: Object.freeze({
    label: 'Orange',
    surfaceClass: 'bg-[#FFF7ED]',
    borderClass: 'border-[#FDBA74]',
    headingClass: 'text-[#C2410C]',
    bodyClass: 'text-[#7C2D12]',
    accentBadgeClass: 'bg-[#FFEDD5] text-[#C2410C] border border-[#FED7AA]',
    accentTextClass: 'text-[#EA580C]',
    dividerClass: 'border-[#FED7AA]',
  }),
  5: Object.freeze({
    label: 'Warm Brown',
    surfaceClass: 'bg-[#FBF6F0]',
    borderClass: 'border-[#DFCBB5]',
    headingClass: 'text-[#6B4226]',
    bodyClass: 'text-[#5C371F]',
    accentBadgeClass: 'bg-[#F3E7D8] text-[#6B4226] border border-[#DFCBB5]',
    accentTextClass: 'text-[#7C4D2B]',
    dividerClass: 'border-[#DFCBB5]',
  }),
});

export const COUPON_ALREADY_USED_MESSAGE = 'Coupon already used, you cannot redeem this coupon.';

export function normalizeCouponCode(rawCode: string): string {
  return rawCode.trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Resolves immutable theme tokens directly from a verified coupon code.
 * Never trusts client-supplied position labels or theme names.
 */
export function getCouponThemeByCode(code: string): CouponThemeTokens | null {
  const def = FOUNDING_COUPONS[normalizeCouponCode(code)];
  if (!def) return null;
  return THEME_BY_POSITION[def.position];
}

export function resolveVerifiedCoupon(
  coupon: VerifiedCouponRecord | null | undefined
): VerifiedCouponRecord | null {
  if (!coupon) return null;
  const def = FOUNDING_COUPONS[normalizeCouponCode(coupon.code)];
  if (!def) return null;
  return Object.freeze({
    code: def.code,
    position: def.position,
    positionLabel: def.positionLabel,
    bannerTitle: `You're our ${def.positionLabel} Customer!`,
    status: coupon.status === 'REDEEMED' ? 'REDEEMED' : 'AVAILABLE',
  });
}

interface CheckCouponRpcRow {
  coupon_code?: string;
  coupon_for?: string;
  customer_position?: number;
  is_used?: boolean;
  message?: string;
}

export type CouponVerificationResult =
  | { success: true; coupon: VerifiedCouponRecord }
  | { success: false; alreadyUsed: boolean; error: string };

/**
 * Verifies a coupon against the Supabase `public.coupons` table via `check_coupon_status`.
 * Checks that the code is one of the 5 allowed coupons and has no existing `coupon_code` row.
 */
export async function verifyCouponAgainstDatabase(
  rawCode: string
): Promise<CouponVerificationResult> {
  const normalized = normalizeCouponCode(rawCode);
  if (!normalized) {
    return {
      success: false,
      alreadyUsed: false,
      error: 'Please enter a coupon code to verify.',
    };
  }

  const { data, error } = await supabase.rpc('check_coupon_status', {
    p_coupon_code: normalized,
  });

  if (error) {
    const code = error.code || '';
    const msg = error.message || '';
    if (
      code === 'PGRST202' ||
      code === '42883' ||
      msg.toLowerCase().includes('could not find the function')
    ) {
      return {
        success: false,
        alreadyUsed: false,
        error:
          'Coupon verification database setup (public.coupons / check_coupon_status) is not installed yet. Run the SQL query in your Supabase SQL Editor.',
      };
    }
    return {
      success: false,
      alreadyUsed: msg.toLowerCase().includes('already used'),
      error: msg || 'Invalid coupon code. Please check your Founding 5 code and try again.',
    };
  }

  const row = (Array.isArray(data) ? data[0] : data) as CheckCouponRpcRow | undefined;
  if (!row || !row.coupon_code) {
    return {
      success: false,
      alreadyUsed: false,
      error: 'Unable to verify coupon right now. Please try again.',
    };
  }

  if (row.is_used) {
    return {
      success: false,
      alreadyUsed: true,
      error: row.message || COUPON_ALREADY_USED_MESSAGE,
    };
  }

  const def = FOUNDING_COUPONS[normalizeCouponCode(row.coupon_code)];
  if (!def) {
    return {
      success: false,
      alreadyUsed: false,
      error: 'Invalid coupon code. Please check your Founding 5 code and try again.',
    };
  }

  return {
    success: true,
    coupon: Object.freeze({
      code: def.code,
      position: def.position,
      positionLabel: def.positionLabel,
      bannerTitle: `You're our ${def.positionLabel} Customer!`,
      status: 'AVAILABLE',
    }),
  };
}

/**
 * Inserts the verified coupon row into `public.coupons` when the customer submits registration.
 * Throws `Coupon already used, you cannot redeem this coupon.` if already recorded.
 */
export async function registerCouponInDatabase(payload: {
  couponCode: string;
  email: string;
  businessName: string;
  licensePlan: string;
}): Promise<void> {
  const normalized = normalizeCouponCode(payload.couponCode);
  const { error } = await supabase.rpc('register_coupon_redemption', {
    p_coupon_code: normalized,
    p_email: payload.email.trim().toLowerCase(),
    p_business_name: payload.businessName.trim(),
    p_license_plan: payload.licensePlan.trim().toUpperCase(),
  });

  if (error) {
    const code = error.code || '';
    const msg = error.message || '';
    if (code === '23505' || msg.toLowerCase().includes('already used')) {
      throw new Error(COUPON_ALREADY_USED_MESSAGE);
    }
    throw new Error(msg || 'Unable to record coupon redemption.');
  }
}

export function getCouponBenefitForPlan(
  plan: PlanDetails,
  coupon: VerifiedCouponRecord | null | undefined
): CouponBenefitSummary | null {
  const verified = resolveVerifiedCoupon(coupon);
  if (!verified) return null;

  if (plan.id === 'educational' || plan.id === 'test-1-inr') {
    return {
      isEligible: false,
      headline: 'Not applicable to test plan',
      detail: 'The Founding 5 free first-period benefit applies only to Standard and Professional plans.',
      dueNowFormatted: plan.formattedPrice,
      dueNowAmount: plan.price,
      regularPriceFormatted: plan.formattedPrice,
    };
  }

  if (plan.isLifetime) {
    return {
      isEligible: false,
      headline: 'Not applicable to Lifetime plans',
      detail: 'The Founding 5 free first-period benefit applies only to Monthly and Yearly plans.',
      dueNowFormatted: plan.formattedPrice,
      dueNowAmount: plan.price,
      regularPriceFormatted: plan.formattedPrice,
    };
  }

  if (plan.isYearly) {
    return {
      isEligible: true,
      headline: 'First year FREE',
      detail: `₹0 due for your first year (then ${plan.formattedPrice}/year).`,
      dueNowFormatted: '₹0',
      dueNowAmount: 0,
      regularPriceFormatted: plan.formattedPrice,
    };
  }

  return {
    isEligible: true,
    headline: 'First month FREE',
    detail: `₹0 due for your first month (then ${plan.formattedPrice}/month).`,
    dueNowFormatted: '₹0',
    dueNowAmount: 0,
    regularPriceFormatted: plan.formattedPrice,
  };
}
