import React, { useState } from 'react';
import { AlertCircle, Check, X } from 'lucide-react';
import { motion } from 'motion/react';
import {
  COUPON_ALREADY_USED_MESSAGE,
  verifyCouponAgainstDatabase,
  type VerifiedCouponRecord,
} from '../lib/couponClient';

export type PlanType = 
  | 'educational' 
  | 'test-1-inr'
  | 'standard'
  | 'standard-monthly' 
  | 'standard-yearly' 
  | 'standard-lifetime' 
  | 'professional-monthly' 
  | 'professional-yearly' 
  | 'professional-lifetime' 
  | 'monthly' 
  | 'yearly' 
  | 'lifetime';

export interface PlanDetails {
  id: PlanType;
  name: string;
  price: number;
  period: string;
  formattedPrice: string;
  isYearly: boolean;
  isLifetime: boolean;
}

export const PLANS: Record<PlanType, PlanDetails> = {
  educational: {
    id: 'educational',
    name: 'Educational (Free)',
    price: 0,
    period: 'free learning edition',
    formattedPrice: '₹0',
    isYearly: false,
    isLifetime: false,
  },
  'test-1-inr': {
    id: 'test-1-inr',
    name: 'Live Payment Test (₹1)',
    price: 1,
    period: 'verification check',
    formattedPrice: '₹1',
    isYearly: false,
    isLifetime: false,
  },
  standard: {
    id: 'standard-yearly',
    name: 'Standard Yearly',
    price: 4999,
    period: 'per year',
    formattedPrice: '₹4,999',
    isYearly: true,
    isLifetime: false,
  },
  'standard-monthly': {
    id: 'standard-monthly',
    name: 'Standard Monthly',
    price: 499,
    period: 'per month',
    formattedPrice: '₹499',
    isYearly: false,
    isLifetime: false,
  },
  'standard-yearly': {
    id: 'standard-yearly',
    name: 'Standard Yearly',
    price: 4999,
    period: 'per year',
    formattedPrice: '₹4,999',
    isYearly: true,
    isLifetime: false,
  },
  'standard-lifetime': {
    id: 'standard-lifetime',
    name: 'Standard Lifetime',
    price: 24999,
    period: 'one-time payment',
    formattedPrice: '₹24,999',
    isYearly: false,
    isLifetime: true,
  },
  'professional-monthly': {
    id: 'professional-monthly',
    name: 'Professional Monthly',
    price: 999,
    period: 'per month',
    formattedPrice: '₹999',
    isYearly: false,
    isLifetime: false,
  },
  'professional-yearly': {
    id: 'professional-yearly',
    name: 'Professional Yearly',
    price: 9999,
    period: 'per year',
    formattedPrice: '₹9,999',
    isYearly: true,
    isLifetime: false,
  },
  'professional-lifetime': {
    id: 'professional-lifetime',
    name: 'Professional Lifetime',
    price: 49999,
    period: 'one-time payment',
    formattedPrice: '₹49,999',
    isYearly: false,
    isLifetime: true,
  },
  monthly: {
    id: 'professional-monthly',
    name: 'Professional Monthly',
    price: 999,
    period: 'per month',
    formattedPrice: '₹999',
    isYearly: false,
    isLifetime: false,
  },
  yearly: {
    id: 'professional-yearly',
    name: 'Professional Yearly',
    price: 9999,
    period: 'per year',
    formattedPrice: '₹9,999',
    isYearly: true,
    isLifetime: false,
  },
  lifetime: {
    id: 'professional-lifetime',
    name: 'Professional Lifetime',
    price: 49999,
    period: 'one-time payment',
    formattedPrice: '₹49,999',
    isYearly: false,
    isLifetime: true,
  },
};

const STANDARD_FEATURES = [
  '1 windows PC access',
  'GST Invoices',
  'Party-wise Ledger Reports',
  'Item-wise Stock Summary',
  'On-invoice Charges module',
  'Import from Excel ( BETA )',
];

const PROFESSIONAL_FEATURES = [
  'All included in Standard plan',
  'Multiple windows PC access',
  'Online and Offline dual sync',
  'HSN-wise Summary',
  'GSTR-1, 2B/2A, 3B reports',
  'Purchase Order, Stock groups, and Godown modules',
  'Export workspace data',
  'Connect one registered GST workspace to another unregistered GST workspace',
  'Generate GST Invoice in unregistered GST workspace connected with GST registered workspace',
];

interface PricingSectionProps {
  onSelectPlan: (plan: PlanDetails, coupon?: VerifiedCouponRecord | null) => void;
}

export const PricingSection: React.FC<PricingSectionProps> = ({ onSelectPlan }) => {
  const [activeTab, setActiveTab] = useState<'monthly' | 'yearly' | 'lifetime'>('yearly');
  const [byCouponEnabled, setByCouponEnabled] = useState(false);
  const [couponTargetTier, setCouponTargetTier] = useState<'standard' | 'professional'>('professional');
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [couponError, setCouponError] = useState('');
  const [isVerifyingCoupon, setIsVerifyingCoupon] = useState(false);
  const [usedCouponPopupMessage, setUsedCouponPopupMessage] = useState<string | null>(null);

  const getActiveStandardPlan = (): PlanDetails => {
    if (activeTab === 'monthly') return PLANS['standard-monthly'];
    if (activeTab === 'yearly') return PLANS['standard-yearly'];
    return PLANS['standard-lifetime'];
  };

  const getActiveProfessionalPlan = (): PlanDetails => {
    if (activeTab === 'monthly') return PLANS['professional-monthly'];
    if (activeTab === 'yearly') return PLANS['professional-yearly'];
    return PLANS['professional-lifetime'];
  };

  const handleToggleByCoupon = (checked: boolean) => {
    setByCouponEnabled(checked);
    setCouponError('');
    setUsedCouponPopupMessage(null);
    if (!checked) {
      setCouponCodeInput('');
    }
  };

  const handleVerifyCouponSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isVerifyingCoupon) return;

    setCouponError('');
    setUsedCouponPopupMessage(null);
    setIsVerifyingCoupon(true);

    try {
      const verification = await verifyCouponAgainstDatabase(couponCodeInput);
      setIsVerifyingCoupon(false);

      if ('error' in verification) {
        setCouponError(verification.error);
        if (verification.alreadyUsed) {
          setUsedCouponPopupMessage(
            verification.error || COUPON_ALREADY_USED_MESSAGE
          );
        }
        return;
      }

      const chosenPlan =
        couponTargetTier === 'standard'
          ? getActiveStandardPlan()
          : getActiveProfessionalPlan();
      onSelectPlan(chosenPlan, verification.coupon);
    } catch {
      setIsVerifyingCoupon(false);
      setCouponError('Unable to verify coupon right now. Please try again.');
    }
  };

  return (
    <motion.section 
      id="pricing" 
      initial={{ opacity: 0.85, y: 5 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="py-16 sm:py-20 bg-[#FCFCFD] border-b border-[#E5E7EB]"
    >
      <div className="max-w-[1240px] mx-auto px-4 sm:px-6 lg:px-8">
        
        {/* Section Header */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-normal text-slate-900 tracking-tight">
            <span className="text-[#4338ca]">Transparent Pricing</span> for Indian Businesses
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-3 max-w-[620px] mx-auto leading-relaxed">
            Protect your shop records with instant local compression, USB drive export, and one-click data recovery.
          </p>

          {/* Pricing Tabs: Monthly / Yearly (Recommended) / Lifetime + By Coupon option */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <div className="inline-flex items-center bg-[#F3F4F6] p-1 rounded-[8px] border border-[#E5E7EB]">
              <button
                type="button"
                onClick={() => setActiveTab('monthly')}
                className={`px-4 sm:px-5 py-2 rounded-[6px] text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'monthly'
                    ? 'bg-white text-[#4338ca] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('yearly')}
                className={`px-4 sm:px-5 py-2 rounded-[6px] text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'yearly'
                    ? 'bg-white text-[#4338ca] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Yearly <span className="text-[10px] bg-indigo-100 text-[#4338ca] px-1.5 py-0.5 rounded ml-1 font-bold">Recommended</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('lifetime')}
                className={`px-4 sm:px-5 py-2 rounded-[6px] text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'lifetime'
                    ? 'bg-white text-[#4338ca] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Lifetime
              </button>
            </div>

            <label
              htmlFor="toggle-by-coupon"
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-[8px] border text-xs font-semibold cursor-pointer transition-colors select-none whitespace-nowrap shrink-0 ${
                byCouponEnabled
                  ? 'bg-indigo-50/70 border-[#4338ca] text-[#4338ca]'
                  : 'bg-white border-[#E5E7EB] text-slate-700 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              <input
                id="toggle-by-coupon"
                type="checkbox"
                checked={byCouponEnabled}
                onChange={(e) => handleToggleByCoupon(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-[#4338ca] cursor-pointer"
              />
              <span>By Coupon</span>
            </label>
          </div>

          {byCouponEnabled && (
            <form
              id="coupon-verification-panel"
              onSubmit={handleVerifyCouponSubmit}
              className="max-w-xl mx-auto mt-5 bg-white border border-[#E5E7EB] rounded-[10px] p-4 sm:p-5 text-left shadow-2xs space-y-3.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900">
                    Redeem by Coupon
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {activeTab === 'lifetime'
                      ? 'First-period free offer applies to Monthly and Yearly plans only (not Lifetime).'
                      : activeTab === 'yearly'
                      ? 'Eligible Founding 5 coupons unlock your first year FREE.'
                      : 'Eligible Founding 5 coupons unlock your first month FREE.'}
                  </p>
                </div>

                <div
                  className="inline-flex items-center bg-[#F3F4F6] p-0.5 rounded-[6px] border border-[#E5E7EB] self-start sm:self-auto"
                  role="group"
                  aria-label="Select plan for coupon redemption"
                >
                  <button
                    type="button"
                    onClick={() => setCouponTargetTier('standard')}
                    className={`px-3 py-1.5 rounded-[5px] text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      couponTargetTier === 'standard'
                        ? 'bg-white text-[#4338ca] shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Standard ({getActiveStandardPlan().formattedPrice})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCouponTargetTier('professional')}
                    className={`px-3 py-1.5 rounded-[5px] text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      couponTargetTier === 'professional'
                        ? 'bg-white text-[#4338ca] shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Professional ({getActiveProfessionalPlan().formattedPrice})
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <input
                  id="coupon-code-input"
                  type="text"
                  value={couponCodeInput}
                  onChange={(e) => {
                    setCouponCodeInput(e.target.value.toUpperCase());
                    if (couponError) setCouponError('');
                  }}
                  placeholder="Enter coupon code (e.g. AAAA-0000)"
                  aria-label="Coupon code"
                  className="flex-1 bg-[#FCFCFD] border border-[#E2E8F0] focus:border-[#4338ca] rounded-[8px] px-3.5 py-2.5 text-xs font-mono tracking-wider text-slate-900 placeholder:text-slate-400 placeholder:font-sans placeholder:tracking-normal focus:outline-none"
                />
                <button
                  id="btn-verify-coupon"
                  type="submit"
                  disabled={isVerifyingCoupon}
                  className="primary-btn text-white font-semibold py-2.5 px-5 rounded-[8px] text-xs cursor-pointer shadow-xs whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2 disabled:opacity-75 disabled:cursor-not-allowed"
                >
                  {isVerifyingCoupon ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <span>Verify Coupon</span>
                  )}
                </button>
              </div>

              {couponError && (
                <div
                  id="coupon-verification-error"
                  role="alert"
                  className="flex items-start gap-2 p-2.5 bg-red-50 border border-red-200 rounded-[8px] text-xs text-red-700"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{couponError}</span>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Pricing Cards Grid (Educational Free + Standard + Professional) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8 items-stretch max-w-6xl mx-auto pt-2">
          
          {/* 1. Educational - Free Plan */}
          <div 
            id="card-pricing-educational"
            className="bg-white border border-[#E5E7EB] rounded-[10px] p-6 sm:p-7 flex flex-col justify-between shadow-2xs text-center"
          >
            <div>
              <h3 className="text-lg font-semibold text-slate-900 mt-2 mb-1">
                Educational (Free)
              </h3>
              <div className="text-4xl font-extrabold text-slate-900 my-2 tabular-nums">
                ₹0
              </div>
              <p className="text-xs text-slate-500 mb-6">
                Free learning &amp; practice edition
              </p>

              <div className="space-y-3 mb-8 text-left">
                {[
                  'Learning mode & ledger practice',
                  'Up to 10 practice vouchers',
                  'Full web trial access',
                  'Standard financial reports demo'
                ].map((item, idx) => (
                  <div key={idx} className="flex items-start gap-2.5">
                    <div className="w-4 h-4 rounded-[3px] bg-emerald-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </div>
                    <span className="text-xs sm:text-sm text-slate-700 font-medium">
                      {item}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <a
              id="btn-pricing-educational"
              href="https://zenterprime.vercel.app"
              target="_blank"
              rel="noopener noreferrer"
              className="secondary-btn w-full text-xs sm:text-sm font-semibold py-3 px-4 rounded-[6px] inline-flex items-center justify-center gap-1.5 cursor-pointer no-underline"
            >
              Get Educational Plan (₹0)
            </a>
          </div>

          {/* 2. Standard Plan */}
          <div 
            id="card-pricing-standard"
            className="bg-white border border-[#C7C5FC] rounded-[10px] p-6 sm:p-7 flex flex-col justify-between shadow-xs text-center relative"
          >
            <div>
              <h3 className="text-lg font-semibold text-slate-900 mt-2 mb-1">
                Standard
              </h3>
              <div className="text-4xl font-extrabold text-[#4338ca] my-2">
                {getActiveStandardPlan().formattedPrice}
              </div>
              <p className="text-xs text-slate-500 mb-6">
                Billed {getActiveStandardPlan().period}
              </p>

              <div className="space-y-3 mb-8 text-left">
                {STANDARD_FEATURES.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-2.5">
                    <div className="w-4 h-4 rounded-[3px] bg-emerald-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </div>
                    <span className="text-xs sm:text-sm text-slate-700 font-medium">
                      {item}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <button
              id="btn-pricing-select-standard"
              type="button"
              onClick={() => onSelectPlan(getActiveStandardPlan(), null)}
              className="secondary-btn w-full text-xs sm:text-sm font-semibold py-3 px-4 rounded-[6px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              Get Standard Plan
            </button>
          </div>

          {/* 3. Professional Plan */}
          <div 
            id="card-pricing-professional"
            className="bg-white border-2 border-[#4338ca] rounded-[10px] p-6 sm:p-7 flex flex-col justify-between shadow-md text-center relative"
          >
            <div>
              <h3 className="text-lg font-semibold text-slate-900 mt-2 mb-1">
                Professional
              </h3>
              <div className="text-4xl font-extrabold text-[#4338ca] my-2">
                {getActiveProfessionalPlan().formattedPrice}
              </div>
              <p className="text-xs text-slate-500 mb-6">
                Billed {getActiveProfessionalPlan().period}
              </p>

              <div className="space-y-3 mb-8 text-left">
                {PROFESSIONAL_FEATURES.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-2.5">
                    <div className="w-4 h-4 rounded-[3px] bg-emerald-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </div>
                    <span className="text-xs sm:text-sm text-slate-700 font-medium">
                      {item}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <button
              id="btn-pricing-select-professional"
              type="button"
              onClick={() => onSelectPlan(getActiveProfessionalPlan(), null)}
              className="primary-btn w-full text-white text-xs sm:text-sm font-semibold py-3 px-4 rounded-[6px] shadow-xs cursor-pointer"
            >
              Get Professional Plan
            </button>
          </div>

        </div>

        {/* ₹1 Live Payment & License Creation Verification Plan */}
        <div
          id="card-pricing-test-1-inr"
          className="max-w-6xl mx-auto mt-6 bg-white border border-[#E5E7EB] rounded-[10px] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs"
        >
          <div className="space-y-1 text-left">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                Live Payment Test Plan
              </h3>
              <span className="text-lg sm:text-xl font-extrabold text-[#4338ca] tabular-nums">
                ₹1
              </span>
              <span className="text-[11px] font-medium text-slate-500">
                one-time verification check
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Runs the full reservation, Razorpay checkout, payment verification, and SHA-256 license key issuance flow for ₹1.
            </p>
          </div>

          <button
            id="btn-pricing-test-1-inr"
            type="button"
            onClick={() => onSelectPlan(PLANS['test-1-inr'], null)}
            className="secondary-btn text-xs sm:text-sm font-semibold py-2.5 px-5 rounded-[6px] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            Pay ₹1 &amp; Test License
          </button>
        </div>

      </div>

      {/* Already-Used Coupon Error Popup */}
      {usedCouponPopupMessage && (
        <div
          id="coupon-already-used-popup"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="coupon-already-used-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-xs"
            onClick={() => setUsedCouponPopupMessage(null)}
          />
          <div className="relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-[12px] p-6 shadow-2xl text-left">
            <button
              type="button"
              onClick={() => setUsedCouponPopupMessage(null)}
              className="absolute top-3.5 right-3.5 text-slate-400 hover:text-slate-700 p-1.5 rounded-[6px] hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="Close popup"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-start gap-3 pr-6">
              <div className="w-9 h-9 rounded-[8px] bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <AlertCircle className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h4
                  id="coupon-already-used-title"
                  className="text-sm font-semibold text-slate-900"
                >
                  Coupon Unavailable
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {usedCouponPopupMessage}
                </p>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[#E2E8F0] flex justify-end">
              <button
                id="btn-close-used-coupon-popup"
                type="button"
                onClick={() => setUsedCouponPopupMessage(null)}
                className="primary-btn text-white font-semibold py-2 px-5 rounded-[8px] text-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.section>
  );
};

export default PricingSection;
