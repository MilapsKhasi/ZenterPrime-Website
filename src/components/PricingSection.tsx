import React, { useState } from 'react';
import { Check, ExternalLink, ShieldCheck, Zap } from 'lucide-react';
import { motion } from 'motion/react';

export type PlanType = 
  | 'educational' 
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
    name: 'Educational Free',
    price: 0,
    period: 'Practice & Learn',
    formattedPrice: '₹0',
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
  onSelectPlan: (plan: PlanDetails) => void;
}

export const PricingSection: React.FC<PricingSectionProps> = ({ onSelectPlan }) => {
  const [activeTab, setActiveTab] = useState<'monthly' | 'yearly' | 'lifetime'>('yearly');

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

          {/* Pricing Tabs: Monthly / Yearly (Recommended) / Lifetime */}
          <div className="inline-flex items-center bg-[#F3F4F6] p-1 rounded-[8px] mt-8 border border-[#E5E7EB]">
            <button
              onClick={() => setActiveTab('monthly')}
              className={`px-4 sm:px-5 py-2 rounded-[6px] text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'monthly'
                  ? 'bg-white text-[#4338ca] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly
            </button>
            <button
              onClick={() => setActiveTab('yearly')}
              className={`px-4 sm:px-5 py-2 rounded-[6px] text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'yearly'
                  ? 'bg-white text-[#4338ca] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Yearly <span className="text-[10px] bg-indigo-100 text-[#4338ca] px-1.5 py-0.5 rounded ml-1 font-bold">Recommended</span>
            </button>
            <button
              onClick={() => setActiveTab('lifetime')}
              className={`px-4 sm:px-5 py-2 rounded-[6px] text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'lifetime'
                  ? 'bg-white text-[#4338ca] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Lifetime
            </button>
          </div>
        </div>

        {/* Pricing Cards Grid (Educational Free + Standard + Professional) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8 items-stretch max-w-6xl mx-auto pt-2">
          
          {/* 1. Educational - Free */}
          <div 
            id="card-pricing-educational"
            className="bg-white border border-[#E5E7EB] rounded-[10px] p-6 sm:p-7 flex flex-col justify-between shadow-2xs text-center"
          >
            <div>
              <h3 className="text-lg font-semibold text-slate-900 mt-2 mb-1">
                Educational Free
              </h3>
              <div className="text-4xl font-extrabold text-slate-900 my-2">
                ₹0
              </div>
              <p className="text-xs text-slate-500 mb-6">
                For students &amp; learning shop accounting
              </p>

              <div className="space-y-3 mb-8 text-left">
                {[
                  'Learning mode & ledger practice',
                  'Up to 10 practice vouchers',
                  'No commercial business use',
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
              className="secondary-btn w-full text-xs sm:text-sm font-semibold py-3 px-4 rounded-[6px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Launch Educational Web</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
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
              onClick={() => onSelectPlan(getActiveStandardPlan())}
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
              onClick={() => onSelectPlan(getActiveProfessionalPlan())}
              className="primary-btn w-full text-white text-xs sm:text-sm font-semibold py-3 px-4 rounded-[6px] shadow-xs cursor-pointer"
            >
              Get Professional Plan
            </button>
          </div>

        </div>

      </div>
    </motion.section>
  );
};

export default PricingSection;
