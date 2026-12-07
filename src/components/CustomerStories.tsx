import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Quote } from 'lucide-react';
import { useMotionProfile } from '../hooks/useMotionProfile';

interface CustomerStory {
  id: string;
  initials: string;
  name: string;
  role: string;
  businessName: string;
  city: string;
  trade: string;
  quote: string;
  outcome: string;
}

const CUSTOMER_STORIES: CustomerStory[] = [
  {
    id: 'shree-ganesh-electronics',
    initials: 'RP',
    name: 'Rajeshbhai Patel',
    role: 'Proprietor',
    businessName: 'Shree Ganesh Electronics',
    city: 'Ahmedabad, Gujarat',
    trade: 'Consumer Electronics Retail',
    quote:
      'Evening festival rush used to stall whenever broadband slowed down on our old cloud software. Moving to ZenterPrime kept every thermal counter running offline at full speed, even during 300+ bill days.',
    outcome: '38% faster checkout billing across 2 retail counters',
  },
  {
    id: 'sri-lakshmi-agencies',
    initials: 'MS',
    name: 'Meenakshi Sundaram',
    role: 'Managing Partner',
    businessName: 'Sri Lakshmi Agencies',
    city: 'Coimbatore, Tamil Nadu',
    trade: 'FMCG Wholesale Distribution',
    quote:
      'Mixing 5%, 12%, and 18% HSN items in wholesale beat bills used to mean manual spreadsheet checks every month. Now GSTR-1 and party outstanding statements are ready for our CA in fifteen minutes.',
    outcome: '15 min monthly GSTR-1 reconciliation for 1,850+ SKUs',
  },
  {
    id: 'gill-medical-surgicals',
    initials: 'HS',
    name: 'Harpreet Singh Gill',
    role: 'Founder',
    businessName: 'Gill Medical & Surgicals',
    city: 'Ludhiana, Punjab',
    trade: 'Pharma & Surgical Supply',
    quote:
      'Keyboard-first invoice entry means our counter staff finishes repeat doctor and clinic orders without lifting a hand off the keys. Low-stock alerts catch fast-moving stock days before it runs dry.',
    outcome: 'Zero billing downtime across 14 months of daily store use',
  },
  {
    id: 'sahyadri-hardware',
    initials: 'SD',
    name: 'Sneha Deshmukh',
    role: 'Operations Head',
    businessName: 'Sahyadri Hardware & Sanitary',
    city: 'Pune, Maharashtra',
    trade: 'Building Materials & Sanitaryware',
    quote:
      'Tracking contractor credit balances and supplier ITC used to require two separate registers. ZenterPrime keeps every customer khata, cheque entry, and 1-click JSON USB backup tidy on our office PC.',
    outcome: '100% ITC match across 48 recurring hardware vendors',
  },
  {
    id: 'agarwal-textiles',
    initials: 'AA',
    name: 'Arvind Agarwal',
    role: 'Director',
    businessName: 'Agarwal Textiles & Sarees',
    city: 'Jaipur, Rajasthan',
    trade: 'Apparel & Wholesale Trading',
    quote:
      'We switch between B2B out-of-state IGST dispatches and walk-in retail bills all day. Automatic state-code detection removes human tax-split mistakes and keeps our festive season stock accurate.',
    outcome: '4,100+ inventory items tracked with instant stock valuation',
  },
  {
    id: 'malabar-spice-mart',
    initials: 'MI',
    name: 'Mohammed Irfan',
    role: 'Owner',
    businessName: 'Malabar Spice & Provisions',
    city: 'Kochi, Kerala',
    trade: 'Grocery & Specialty Retail',
    quote:
      'No recurring cloud lag, no forced per-user seat fees—our whole accounting history stays locally on our Windows machine with daily backup copies ready whenever we audit.',
    outcome: '2-second barcode scan to thermal receipt print time',
  },
];

const EASE_CURVE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const CustomerStories: React.FC = () => {
  const [activeIndex, setActiveIndex] = useState(0);
  const { prefersReducedMotion } = useMotionProfile();
  const total = CUSTOMER_STORIES.length;

  const handlePrev = () => {
    setActiveIndex((prev) => (prev - 1 + total) % total);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % total);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handlePrev();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleNext();
    }
  };

  const primaryStory = CUSTOMER_STORIES[activeIndex];
  const secondaryStory = CUSTOMER_STORIES[(activeIndex + 1) % total];

  const renderCard = (story: CustomerStory, hideOnMobile = false) => (
    <article
      key={story.id}
      className={`${
        hideOnMobile ? 'hidden md:flex' : 'flex'
      } flex-col justify-between bg-white border border-[#E5E7EB] rounded-[10px] p-6 sm:p-8 shadow-2xs min-h-[270px]`}
    >
      <div>
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-[8px] bg-[#EEF2FF] text-[#4338ca] flex items-center justify-center font-semibold text-sm shrink-0">
              {story.initials}
            </div>
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                {story.businessName}
              </p>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                <span>{story.trade}</span>
                <span aria-hidden="true">·</span>
                <span>{story.city}</span>
              </div>
            </div>
          </div>

          <Quote className="w-5 h-5 text-indigo-200 shrink-0 mt-0.5" aria-hidden="true" />
        </div>

        <blockquote className="text-sm sm:text-[15px] text-slate-700 leading-relaxed">
          &ldquo;{story.quote}&rdquo;
        </blockquote>
      </div>

      <div className="mt-6 pt-4 border-t border-[#F1F5F9] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="text-xs text-slate-600">
          <span className="font-semibold text-slate-900">{story.name}</span>
          <span aria-hidden="true"> · </span>
          <span>{story.role}</span>
        </div>
        <p className="text-xs font-medium text-[#4338ca] tabular-nums">
          {story.outcome}
        </p>
      </div>
    </article>
  );

  return (
    <section
      id="customer-stories"
      aria-label="Customer Stories"
      onKeyDown={handleKeyDown}
      className="py-16 sm:py-20 bg-[#F9F9F9] border-b border-[#E5E7EB]"
    >
      <div className="max-w-[1240px] mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header + Carousel Navigation Controls */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 mb-10 sm:mb-12">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.4, ease: EASE_CURVE }}
            className="max-w-2xl"
          >
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-normal text-slate-900 tracking-tight text-balance">
              Stories from <span className="text-[#4338ca]">Indian Businesses</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-3 max-w-[600px] leading-relaxed">
              Retail counters, medical stores, and wholesale distributors across India trust ZenterPrime to keep GST billing and daily ledgers running smoothly offline.
            </p>
          </motion.div>

          <div className="flex items-center gap-3 shrink-0 self-start sm:self-end">
            <span className="text-xs font-medium text-slate-500 tabular-nums mr-1">
              {String(activeIndex + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
            </span>
            <button
              id="btn-stories-prev"
              type="button"
              onClick={handlePrev}
              aria-label="Previous customer testimonial"
              className="w-10 h-10 rounded-[6px] bg-white border border-[#E5E7EB] text-slate-700 hover:border-[#4338ca] hover:text-[#4338ca] inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4338ca]"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              id="btn-stories-next"
              type="button"
              onClick={handleNext}
              aria-label="Next customer testimonial"
              className="w-10 h-10 rounded-[6px] bg-white border border-[#E5E7EB] text-slate-700 hover:border-[#4338ca] hover:text-[#4338ca] inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4338ca]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Carousel Viewport */}
        <div
          role="region"
          aria-roledescription="carousel"
          aria-label="Indian business customer testimonials"
          className="overflow-hidden"
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeIndex}
              initial={prefersReducedMotion ? false : { opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, x: -18 }}
              transition={{ duration: 0.22, ease: EASE_CURVE }}
              className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8 items-stretch"
            >
              {renderCard(primaryStory, false)}
              {renderCard(secondaryStory, true)}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Interactive Slide Selector Controls */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2" role="tablist" aria-label="Select customer story">
          {CUSTOMER_STORIES.map((story, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={story.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`View testimonial from ${story.businessName}`}
                onClick={() => setActiveIndex(idx)}
                className={`h-2 rounded-[4px] transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4338ca] ${
                  isActive
                    ? 'w-8 bg-[#4338ca]'
                    : 'w-2.5 bg-slate-300 hover:bg-slate-400'
                }`}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default CustomerStories;
