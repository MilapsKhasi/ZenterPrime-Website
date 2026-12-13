import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  CheckCircle2, 
  Download, 
  Copy, 
  Check, 
  ArrowRight, 
  ArrowLeft,
  Laptop, 
  ExternalLink, 
  ShieldCheck,
  Building2,
  Lock,
  Mail,
  Eye,
  EyeOff,
  Clock,
  AlertCircle,
  CreditCard,
  Bell,
  FileText
} from 'lucide-react';
import { PlanDetails } from './PricingSection';
import {
  type AppReleaseInfo,
  DEFAULT_APP_RELEASE,
  triggerReleaseDownload,
} from '../config/releaseConfig';
import {
  resolveStep1PurchasePlan,
  savePurchaseCustomerDetails,
  type IssuedLicenseDelivery,
  type Step1PurchasePlan,
  type Step1PurchaseRecord,
} from '../lib/licensingClient';
import {
  getCouponBenefitForPlan,
  getCouponThemeByCode,
  registerCouponInDatabase,
  resolveVerifiedCoupon,
  type VerifiedCouponRecord,
} from '../lib/couponClient';
import {
  createRazorpayOrder,
  loadRazorpayCheckoutScript,
  recordRazorpayPaymentFailure,
  verifyRazorpayPayment,
} from '../lib/razorpayClient';
import { setLaunchReminderEnabled } from '../lib/launchReminder';
import confetti from 'canvas-confetti';

export type ModalType = 
  | 'get-started'
  | 'checkout'
  | 'demo' 
  | 'contact' 
  | 'feature-summary' 
  | 'feature-inventory' 
  | 'feature-restore' 
  | 'license-success' 
  | 'about'
  | 'privacy'
  | 'terms'
  | null;

export const TRIAL_WEB_URL = "https://zenterprime.vercel.app";

export interface InitialCheckoutReservation {
  purchaseId: string;
  email: string;
  businessName: string;
  plan: Step1PurchasePlan;
  zPin: string;
  createdAt?: string;
}

interface ModalsProps {
  activeModal: ModalType;
  isReleased: boolean;
  latestRelease?: AppReleaseInfo;
  onClose: () => void;
  onViewCountdown?: () => void;
  selectedPlan: PlanDetails;
  verifiedCoupon?: VerifiedCouponRecord | null;
  initialReservation?: InitialCheckoutReservation | null;
  onPlanChange: (plan: PlanDetails) => void;
  onLicenseIssued?: (license: IssuedLicenseDelivery) => void;
}

export const Modals: React.FC<ModalsProps> = ({ 
  activeModal, 
  isReleased,
  latestRelease = DEFAULT_APP_RELEASE,
  onClose, 
  onViewCountdown,
  selectedPlan,
  verifiedCoupon = null,
  initialReservation = null,
  onLicenseIssued,
}) => {
  const [downloadTriggered, setDownloadTriggered] = useState(false);

  // Checkout multi-step states
  const [checkoutStep, setCheckoutStep] = useState<'account' | 'payment' | 'reminder-saved' | 'processing' | 'failed' | 'success'>('account');
  const [accountEmail, setAccountEmail] = useState('');
  const [accountBusiness, setAccountBusiness] = useState('');
  const [accountPin, setAccountPin] = useState('');
  const [showPin, setShowPin] = useState(false);

  const [isSavingStep1, setIsSavingStep1] = useState(false);
  const [isInitiatingPayment, setIsInitiatingPayment] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [savedPurchase, setSavedPurchase] = useState<Step1PurchaseRecord | null>(null);
  const [issuedLicense, setIssuedLicense] = useState<IssuedLicenseDelivery | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [downloadedTxt, setDownloadedTxt] = useState(false);
  const idempotencyKeyRef = useRef<string>('');
  const zPinRef = useRef<string>('');

  // Contact form states
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactSubmitted, setContactSubmitted] = useState(false);

  const regenerateIdempotencyKey = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      idempotencyKeyRef.current = crypto.randomUUID();
    } else {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      idempotencyKeyRef.current = `zpo_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    }
  };

  const canPayNow = isReleased;

  useEffect(() => {
    if (activeModal === 'checkout') {
      setDownloadTriggered(false);
      setShowPin(false);
      setIsSavingStep1(false);
      setIsInitiatingPayment(false);
      setCheckoutError('');
      setPaymentError('');
      setIssuedLicense(null);
      setCopiedKey(false);
      setDownloadedTxt(false);
      regenerateIdempotencyKey();
      if (canPayNow) {
        void loadRazorpayCheckoutScript();
      }

      if (initialReservation) {
        setAccountEmail(initialReservation.email);
        setAccountBusiness(initialReservation.businessName);
        setAccountPin('');
        zPinRef.current = initialReservation.zPin;
        setSavedPurchase({
          purchaseId: initialReservation.purchaseId,
          email: initialReservation.email,
          businessName: initialReservation.businessName,
          plan: initialReservation.plan,
          status: 'reserved',
          createdAt: initialReservation.createdAt || new Date().toISOString(),
        });
        setCheckoutStep('payment');
      } else {
        setCheckoutStep('account');
        setAccountEmail('');
        setAccountBusiness('');
        setAccountPin('');
        zPinRef.current = '';
        setSavedPurchase(null);
      }
    } else {
      zPinRef.current = '';
    }
  }, [activeModal, selectedPlan.id, initialReservation, canPayNow]);

  useEffect(() => {
    if (activeModal === 'checkout' && canPayNow) {
      void loadRazorpayCheckoutScript();
    }
  }, [activeModal, canPayNow]);

  const activeCoupon = resolveVerifiedCoupon(verifiedCoupon);
  const couponTheme = activeCoupon ? getCouponThemeByCode(activeCoupon.code) : null;
  const couponBenefit = activeCoupon
    ? getCouponBenefitForPlan(selectedPlan, activeCoupon)
    : null;

  if (!activeModal) return null;

  const handleCopyLicense = (key: string) => {
    navigator.clipboard.writeText(key);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const handleDownloadLicenseTxt = (license: IssuedLicenseDelivery) => {
    if (!license.activationKey) return;
    const issuedDate = license.purchasedAt
      ? new Date(license.purchasedAt).toLocaleString('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : new Date().toLocaleString('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        });

    const lines = [
      '====================================================================',
      `ZenterPrime ${latestRelease.displayVersion} — Official License Certificate`,
      '====================================================================',
      '',
      `License Activation Key : ${license.activationKey}`,
      `Plan Name              : ${license.planName}`,
      `Billing Duration       : ${license.billingDuration}`,
      `Amount Paid            : ₹${license.amountInr}`,
      `Validity               : ${formatExpiryDisplay(license)}`,
      '',
      'Account Details',
      '--------------------------------------------------------------------',
      `Business Name          : ${license.businessName}`,
      `Licensed Email         : ${license.email}`,
      `License ID             : ${license.licenseId}`,
      `Payment Reference      : ${license.paymentReference || 'Confirmed'}`,
      `Issued On              : ${issuedDate}`,
      '',
      'IMPORTANT SECURITY NOTICE',
      '--------------------------------------------------------------------',
      'Please keep this file and your activation key in a safe place.',
      'For your security, our server stores only a cryptographic SHA-256',
      'hash of this key. This full license key will NOT be shown again',
      'once you close the confirmation screen.',
      '',
      'Activation Instructions',
      '--------------------------------------------------------------------',
      '1. Open ZenterPrime (or go to Account Login -> Enter License Key).',
      `2. Enter your registered email (${license.email}) and the`,
      '   License Activation Key above to activate your plan.',
      '====================================================================',
      '',
    ];

    const blob = new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safePrefix = (license.licenseId || 'ZenterPrime').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12);
    link.href = url;
    link.download = `ZenterPrime-License-${safePrefix}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    setDownloadedTxt(true);
    setTimeout(() => setDownloadedTxt(false), 2500);
  };

  const handleDownloadExe = () => {
    if (!isReleased) return;
    setDownloadTriggered(true);
    triggerReleaseDownload(latestRelease);
  };

  const formatExpiryDisplay = (license: IssuedLicenseDelivery) => {
    if (license.billingDuration === 'lifetime' || !license.expiresAt) {
      return 'Lifetime (No Expiration)';
    }
    const parsed = new Date(license.expiresAt);
    if (Number.isNaN(parsed.getTime())) return license.expiresAt;
    return parsed.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const handleProceedToPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingStep1) return;

    const cleanEmail = accountEmail.trim().toLowerCase();
    const cleanBusiness = accountBusiness.trim();
    const cleanPin = accountPin.trim();

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setCheckoutError('Please enter a valid email address.');
      return;
    }
    if (cleanBusiness.length < 2 || cleanBusiness.length > 140) {
      setCheckoutError('Please enter your business or store name (2–140 characters).');
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setCheckoutError('Security Z-PIN must be 4 to 6 numeric digits.');
      return;
    }

    setCheckoutError('');
    setIsSavingStep1(true);

    try {
      const saved = await savePurchaseCustomerDetails({
        email: cleanEmail,
        businessName: cleanBusiness,
        zPin: cleanPin,
        plan: selectedPlan.id,
        idempotencyKey: idempotencyKeyRef.current,
      });

      if (activeCoupon) {
        await registerCouponInDatabase({
          couponCode: activeCoupon.code,
          email: saved.email,
          businessName: saved.businessName,
          licensePlan: saved.plan,
        });
      }

      setAccountEmail(saved.email);
      setAccountBusiness(saved.businessName);
      zPinRef.current = cleanPin;
      setAccountPin('');
      setShowPin(false);
      setSavedPurchase(saved);
      setPaymentError('');
      setIsSavingStep1(false);
      setCheckoutStep('payment');
    } catch (err: unknown) {
      setIsSavingStep1(false);
      setCheckoutError(
        err instanceof Error ? err.message : 'Unable to save your details. Please try again.'
      );
    }
  };

  const handleRemindMeOnLaunchDay = () => {
    const targetEmail = (savedPurchase?.email || accountEmail).trim().toLowerCase();
    const targetPurchaseId = savedPurchase?.purchaseId || '';
    setLaunchReminderEnabled(targetPurchaseId, true, targetEmail);
    zPinRef.current = '';
    setPaymentError('');
    setCheckoutStep('reminder-saved');
  };

  const handleLaunchRazorpayCheckout = async () => {
    if (!canPayNow) {
      handleRemindMeOnLaunchDay();
      return;
    }
    if (isInitiatingPayment) return;

    const targetEmail = (savedPurchase?.email || accountEmail).trim().toLowerCase();
    const targetBusiness = (savedPurchase?.businessName || accountBusiness).trim();
    const targetPurchaseId = savedPurchase?.purchaseId || '';
    const resolvedPlan = savedPurchase?.plan || resolveStep1PurchasePlan(selectedPlan.id);

    if (!targetPurchaseId) {
      setPaymentError('Reservation reference is missing. Please go back and save your details first.');
      return;
    }

    setPaymentError('');
    setIsInitiatingPayment(true);

    try {
      const [scriptLoaded, order] = await Promise.all([
        loadRazorpayCheckoutScript(),
        createRazorpayOrder({
          purchaseId: targetPurchaseId,
          plan: resolvedPlan,
          email: targetEmail,
          businessName: targetBusiness,
          couponCode: activeCoupon?.code || null,
          zPin: zPinRef.current || undefined,
          idempotencyKey: idempotencyKeyRef.current,
        }),
      ]);

      if (order.zeroAmountActivated && order.license) {
        zPinRef.current = '';
        setIsInitiatingPayment(false);
        setIssuedLicense(order.license);
        setCheckoutStep('success');
        onLicenseIssued?.(order.license);
        try {
          void confetti({ particleCount: 70, spread: 60, origin: { y: 0.65 } });
        } catch {
          // Ignore confetti errors in reduced-motion or headless browsers
        }
        return;
      }

      if (!scriptLoaded || typeof window.Razorpay !== 'function') {
        throw new Error(
          'Unable to load Razorpay Checkout gateway. Please check your connection and try again.'
        );
      }

      let paymentHandledOrFailed = false;

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency || 'INR',
        name: 'ZenterPrime',
        description: `${order.planName || selectedPlan.name} License`,
        order_id: order.orderId,
        prefill: {
          name: targetBusiness,
          email: targetEmail,
        },
        notes: {
          purchase_id: targetPurchaseId,
          plan: resolvedPlan,
          ...(activeCoupon ? { coupon_code: activeCoupon.code } : {}),
        },
        theme: {
          color: '#4338ca',
        },
        modal: {
          escape: true,
          confirm_close: true,
          ondismiss: () => {
            setIsInitiatingPayment(false);
            if (!paymentHandledOrFailed) {
              setPaymentError(
                'Payment window was closed before completing payment. Click Pay below when you are ready to retry.'
              );
            }
          },
        },
        handler: async (razorpayResponse) => {
          paymentHandledOrFailed = true;
          setCheckoutStep('processing');
          try {
            const license = await verifyRazorpayPayment({
              purchaseId: targetPurchaseId,
              plan: resolvedPlan,
              email: targetEmail,
              businessName: targetBusiness,
              couponCode: activeCoupon?.code || null,
              zPin: zPinRef.current || undefined,
              idempotencyKey: idempotencyKeyRef.current,
              razorpay_order_id: razorpayResponse.razorpay_order_id,
              razorpay_payment_id: razorpayResponse.razorpay_payment_id,
              razorpay_signature: razorpayResponse.razorpay_signature,
            });
            zPinRef.current = '';
            setIsInitiatingPayment(false);
            setIssuedLicense(license);
            setCheckoutStep('success');
            onLicenseIssued?.(license);
            try {
              void confetti({ particleCount: 70, spread: 60, origin: { y: 0.65 } });
            } catch {
              // Ignore confetti errors
            }
          } catch (verifyErr: unknown) {
            setIsInitiatingPayment(false);
            setCheckoutError(
              verifyErr instanceof Error
                ? verifyErr.message
                : 'Unable to verify payment signature.'
            );
            setCheckoutStep('failed');
          }
        },
      });

      rzp.on('payment.failed', (failureResp) => {
        paymentHandledOrFailed = true;
        setIsInitiatingPayment(false);
        const failureReason =
          failureResp.error?.description ||
          failureResp.error?.reason ||
          'Payment was not completed. Your reservation remains saved so you can retry or log in later to complete payment.';
        void recordRazorpayPaymentFailure({
          razorpay_order_id: failureResp.error?.metadata?.order_id || order.orderId,
          razorpay_payment_id: failureResp.error?.metadata?.payment_id,
          reason: failureReason,
          metadata: {
            code: failureResp.error?.code || null,
            source: failureResp.error?.source || null,
            step: failureResp.error?.step || null,
          },
        });
        setPaymentError(failureReason);
        setCheckoutStep('payment');
      });

      rzp.open();
    } catch (err: unknown) {
      setIsInitiatingPayment(false);
      setPaymentError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to Razorpay payment gateway. Please try again.'
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
      
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-slate-900/55 transition-opacity backdrop-blur-xs"
        onClick={onClose}
      />

      {/* Modal Container */}
      <div className="relative w-full max-w-4xl bg-white rounded-[12px] border border-[#E2E8F0] z-10 shadow-2xl overflow-hidden">
        
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 z-20 text-slate-400 hover:text-slate-700 p-1.5 rounded-[6px] hover:bg-slate-100 transition-colors cursor-pointer"
          aria-label="Close dialog"
        >
          <X className="w-5 h-5" />
        </button>

        {/* 1. GET STARTED POPUP */}
        {activeModal === 'get-started' && (
          <div className="p-8">
            <div className="mb-5">
              <span className="text-xs font-semibold text-[#4338ca] uppercase tracking-wider block mb-1">
                Evaluation Options
              </span>
              <h3 className="text-xl font-normal text-slate-900 tracking-tight">
                Get Started with ZenterPrime {latestRelease.displayVersion}
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Choose how you want to evaluate ZenterPrime for your business:
              </p>
            </div>

            <div className="space-y-3 mb-5">
              <div className="bg-[#FCFDFE] border border-[#E5E7EB] rounded-[8px] p-4">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-[6px] bg-[#4338ca] text-white flex items-center justify-center shrink-0">
                      {isReleased ? <Download className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                    </div>
                    <div>
                      <h4 className="text-sm font-normal text-slate-900">
                        {isReleased
                          ? `Download ZenterPrime ${latestRelease.displayVersion}`
                          : `ZenterPrime ${latestRelease.displayVersion} Desktop`}
                      </h4>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {isReleased
                          ? `${latestRelease.installerFileName} (${latestRelease.fileSizeLabel})`
                          : 'Releasing 31 December 2026, 00:00 IST'}
                      </p>
                    </div>
                  </div>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                    isReleased
                      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                      : 'text-amber-700 bg-amber-50 border-amber-200'
                  }`}>
                    {isReleased ? 'Windows Desktop' : 'Coming Soon'}
                  </span>
                </div>

                <p className="text-xs text-slate-600 mb-3 leading-relaxed">
                  Full offline desktop application for Windows. Includes GST billing, inventory, customer ledger, and direct thermal printing.
                </p>

                {isReleased ? (
                  <button
                    id="btn-download-zenterprime-74"
                    onClick={handleDownloadExe}
                    className="primary-btn w-full text-white font-semibold py-2.5 px-4 rounded-[6px] text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download ZenterPrime {latestRelease.displayVersion}</span>
                  </button>
                ) : (
                  <button
                    id="btn-view-launch-countdown"
                    type="button"
                    onClick={() => {
                      onClose();
                      onViewCountdown?.();
                    }}
                    className="primary-btn w-full text-white font-semibold py-2.5 px-4 rounded-[6px] text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>View Launch Countdown</span>
                  </button>
                )}
              </div>

              <div className="bg-[#FCFDFE] border border-[#E5E7EB] rounded-[8px] p-4">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-[6px] bg-[#F3F4F6] text-[#4338ca] flex items-center justify-center shrink-0">
                      <Laptop className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-normal text-slate-900">
                        Start 14-days web trial
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Browser version • No installation required
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-semibold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded">
                    Web Preview
                  </span>
                </div>

                <p className="text-xs text-slate-600 mb-3 leading-relaxed">
                  Explore full invoicing, inventory tracking, and balance sheet analytics directly in your web browser.
                </p>

                <a
                  id="btn-start-14-days-web-trial"
                  href={TRIAL_WEB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="secondary-btn w-full font-semibold py-2.5 px-4 rounded-[6px] text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Start 14-days web trial</span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                </a>
              </div>
            </div>

            {downloadTriggered && (
              <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-[6px] text-xs text-emerald-900">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Download started for {latestRelease.installerFileName}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 2. TWO-COLUMN LICENSE CHECKOUT & ACCOUNT CREATION FLOW */}
        {activeModal === 'checkout' && (
          <div id="checkout-modal" className="grid grid-cols-1 md:grid-cols-12 min-h-[520px]">
            
            {/* Left Column: Brand & Plan Summary */}
            <div className="md:col-span-5 bg-[#F8FAFC] p-6 sm:p-8 border-r border-[#E2E8F0] flex flex-col justify-between">
              <div>
                {/* Brand Header */}
                <div className="flex items-center gap-3 mb-8">
                  <div className="w-10 h-10 rounded-[8px] bg-[#4338ca] text-white flex items-center justify-center font-bold text-xl shadow-xs">
                    Z
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 leading-tight">
                      ZenterPrime
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Account-Based Software Licensing
                    </p>
                  </div>
                </div>

                {/* Selected Plan Card */}
                <div className="bg-white border border-[#E2E8F0] rounded-[8px] p-4 mb-6 shadow-xs">
                  <span className="text-[11px] font-semibold text-slate-500 block mb-1">
                    Selected Plan
                  </span>
                  <div className="flex items-baseline justify-between gap-3">
                    <div>
                      <h5 className="text-sm font-bold text-slate-900">
                        {selectedPlan.name}
                      </h5>
                      {couponBenefit && couponTheme && (
                        <p className={`text-[11px] font-medium mt-1 ${couponTheme.accentTextClass}`}>
                          {couponBenefit.headline}
                        </p>
                      )}
                    </div>
                    <div className="text-right tabular-nums">
                      {couponBenefit?.isEligible && couponTheme ? (
                        <>
                          <span className={`text-base font-bold ${couponTheme.accentTextClass}`}>
                            {couponBenefit.dueNowFormatted}
                          </span>
                          <span className="text-[11px] text-slate-400 line-through block">
                            {selectedPlan.formattedPrice}
                            {selectedPlan.isYearly ? '/year' : '/month'}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-base font-bold text-[#4338ca]">
                            {selectedPlan.formattedPrice}
                          </span>
                          <span className="text-[11px] text-slate-500 block">
                            {selectedPlan.id === 'educational'
                              ? 'free edition'
                              : selectedPlan.isLifetime
                              ? 'one-time'
                              : selectedPlan.isYearly
                              ? '/year'
                              : '/month'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Features Checklist */}
                <div className="space-y-3">
                  {[
                    'Email & Account Bound License',
                    'Verified Payment & Key Issuance',
                    'Hashed Security Z-PIN Protection',
                    'Automatic Login License Sync'
                  ].map((feat, idx) => (
                    <div key={idx} className="flex items-center gap-2.5">
                      <div className="w-5 h-5 rounded-full bg-indigo-50 text-[#4338ca] flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </div>
                      <span className="text-xs font-medium text-slate-700">
                        {feat}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Bottom decorative security note */}
              <div className="mt-8 pt-4 border-t border-slate-200/60 flex items-center justify-center">
                <div className="w-full bg-indigo-50/50 border border-indigo-100 rounded-[8px] p-3 text-center">
                  <span className="text-[11px] font-medium text-[#4338ca] inline-flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>256-Bit Encrypted &amp; Server-Verified</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Right Column: Form Steps */}
            <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-between bg-white">
              
              <div>
                {/* Personalized Founding 5 Customer Banner (rendered from verified coupon record) */}
                {activeCoupon && couponTheme && (
                  <div
                    id="coupon-customer-banner"
                    data-coupon-position={activeCoupon.position}
                    className={`mb-5 rounded-[8px] border p-4 ${couponTheme.surfaceClass} ${couponTheme.borderClass}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p
                          id="coupon-customer-banner-title"
                          className={`text-sm sm:text-base font-semibold tracking-tight ${couponTheme.headingClass}`}
                        >
                          {activeCoupon.bannerTitle}
                        </p>
                        {couponBenefit && (
                          <p className={`text-xs leading-relaxed ${couponTheme.bodyClass}`}>
                            {couponBenefit.isEligible
                              ? `${couponBenefit.headline} · ${couponBenefit.detail}`
                              : couponBenefit.detail}
                          </p>
                        )}
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold px-2 py-0.5 rounded shrink-0 ${couponTheme.accentBadgeClass}`}
                      >
                        {activeCoupon.code}
                      </span>
                    </div>
                  </div>
                )}

                {/* Subtle 2-step indicator for checkout flow */}
                {(checkoutStep === 'account' || checkoutStep === 'payment') && (
                  <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500 mb-3">
                    <span
                      className={
                        checkoutStep === 'account'
                          ? 'text-[#4338ca] font-semibold'
                          : 'text-emerald-700 inline-flex items-center gap-1'
                      }
                    >
                      {checkoutStep === 'payment' && <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />}
                      <span>1. Account Details</span>
                    </span>
                    <span className="text-slate-300">/</span>
                    <span
                      className={
                        checkoutStep === 'payment' ? 'text-[#4338ca] font-semibold' : 'text-slate-400'
                      }
                    >
                      {canPayNow ? '2. Razorpay Payment' : '2. Reservation'}
                    </span>
                  </div>
                )}

                {/* Header */}
                <div className="mb-6">
                  {checkoutStep === 'payment' ? (
                    <>
                      <h3 className="text-2xl font-normal text-slate-900 tracking-tight">
                        {!canPayNow
                          ? 'License Reserved'
                          : couponBenefit?.isEligible && couponBenefit.dueNowAmount === 0
                          ? 'Confirm Coupon Activation'
                          : 'Complete Payment'}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                        {!canPayNow
                          ? `Your license reservation for ${selectedPlan.name} is saved. Payments open on 31 December 2026 at 00:00 IST.`
                          : couponBenefit?.isEligible && couponBenefit.dueNowAmount === 0
                          ? 'Your reservation is saved. Confirm below to activate your eligible first period.'
                          : `Your reservation is saved. Click Pay below to open the Razorpay gateway for ${selectedPlan.name}.`}
                      </p>
                    </>
                  ) : checkoutStep === 'reminder-saved' ? (
                    <>
                      <h3 className="text-2xl font-normal text-slate-900 tracking-tight">
                        Launch Reminder Set
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        Your reservation is confirmed and we&apos;ll remind you when ZenterPrime launches on 31 December 2026 at 00:00 IST.
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 className="text-2xl font-normal text-slate-900 tracking-tight">
                        {checkoutStep === 'success'
                          ? 'License Issued'
                          : canPayNow
                          ? 'Activate License'
                          : 'Reserve License'}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {checkoutStep === 'success'
                          ? 'Your order is confirmed and your account license activation key is ready.'
                          : canPayNow
                          ? 'Enter your account details and Security Z-PIN to continue to payment.'
                          : 'Enter your account details and Security Z-PIN to reserve your license before launch.'}
                      </p>
                    </>
                  )}
                </div>

                {/* Step 1: Account Details (Email Address, Business Name, Security Z-PIN) */}
                {checkoutStep === 'account' && (
                  <form onSubmit={handleProceedToPayment} className="space-y-4">
                    
                    {/* Email Field */}
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-[#4338ca]" />
                        <span>Email Address *</span>
                      </label>
                      <input
                        id="checkout-email-input"
                        type="email"
                        required
                        value={accountEmail}
                        onChange={(e) => {
                          setAccountEmail(e.target.value);
                          if (checkoutError) setCheckoutError('');
                        }}
                        placeholder="you@example.com"
                        className="w-full bg-white border border-[#E2E8F0] focus:border-[#4338ca] rounded-[8px] px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none shadow-2xs"
                      />
                    </div>

                    {/* Business Name Field */}
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-[#4338ca]" />
                        <span>Business Name *</span>
                      </label>
                      <input
                        id="checkout-business-input"
                        type="text"
                        required
                        minLength={2}
                        maxLength={140}
                        value={accountBusiness}
                        onChange={(e) => {
                          setAccountBusiness(e.target.value);
                          if (checkoutError) setCheckoutError('');
                        }}
                        placeholder="e.g. Shree Ganesh Retail & General Store"
                        className="w-full bg-white border border-[#E2E8F0] focus:border-[#4338ca] rounded-[8px] px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none shadow-2xs"
                      />
                    </div>

                    {/* Security Z-PIN Field */}
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-[#4338ca]" />
                        <span>Security Z-PIN (4-6 digits) *</span>
                      </label>
                      <div className="relative">
                        <input
                          id="checkout-zpin-input"
                          type={showPin ? 'text' : 'password'}
                          inputMode="numeric"
                          pattern="\d{4,6}"
                          maxLength={6}
                          required
                          value={accountPin}
                          onChange={(e) => {
                            const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
                            setAccountPin(digitsOnly);
                            if (checkoutError) setCheckoutError('');
                          }}
                          placeholder="••••"
                          className="w-full bg-white border border-[#E2E8F0] focus:border-[#4338ca] rounded-[8px] px-3.5 py-2.5 pr-10 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none shadow-2xs tracking-widest font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPin(!showPin)}
                          className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                          aria-label={showPin ? 'Hide Security Z-PIN' : 'Show Security Z-PIN'}
                        >
                          {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {/* Helper Banner */}
                    <div className="flex items-center gap-2.5 p-3 bg-emerald-50/70 border border-emerald-200/60 rounded-[8px] text-xs text-emerald-900">
                      <div className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </div>
                      <span>Your Security Z-PIN is cryptographically hashed on the server and never stored in plaintext.</span>
                    </div>

                    {checkoutError && (
                      <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-[8px] text-xs text-red-700">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{checkoutError}</span>
                      </div>
                    )}

                    {/* Footer Actions */}
                    <div className="pt-4 flex items-center justify-between border-t border-[#E2E8F0]">
                      <button
                        type="button"
                        onClick={onClose}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer inline-flex items-center gap-1"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back</span>
                      </button>

                      <button
                        id="btn-checkout-continue-payment"
                        type="submit"
                        disabled={isSavingStep1}
                        className="primary-btn text-white font-semibold py-2.5 px-6 rounded-[8px] text-xs flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-75 disabled:cursor-not-allowed"
                      >
                        {isSavingStep1 ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>Saving Details...</span>
                          </>
                        ) : (
                          <>
                            <span>
                              {!canPayNow
                                ? `Reserve ${selectedPlan.name}`
                                : couponBenefit?.isEligible
                                ? `Continue · ${couponBenefit.headline} (${couponBenefit.dueNowFormatted})`
                                : `Review & Pay ${selectedPlan.formattedPrice}`}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}

                {/* Step 2: Razorpay Payment Gateway */}
                {checkoutStep === 'payment' && (
                  <div id="razorpay-payment-step" className="space-y-5">
                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-[8px] px-4 divide-y divide-slate-200/80 text-xs">
                      <div className="py-3 flex items-center justify-between gap-4">
                        <span className="text-slate-500 shrink-0">Business Name</span>
                        <span className="font-medium text-slate-900 text-right break-words">
                          {savedPurchase?.businessName || accountBusiness}
                        </span>
                      </div>
                      <div className="py-3 flex items-center justify-between gap-4">
                        <span className="text-slate-500 shrink-0">Account Email</span>
                        <span className="font-medium text-slate-900 text-right break-all">
                          {savedPurchase?.email || accountEmail}
                        </span>
                      </div>
                      <div className="py-3 flex items-center justify-between gap-4">
                        <span className="text-slate-500 shrink-0">Selected Plan</span>
                        <span className="font-medium text-slate-900 text-right tabular-nums">
                          {selectedPlan.name} &middot;{' '}
                          {couponBenefit?.isEligible && couponTheme ? (
                            <>
                              <span className={`font-semibold ${couponTheme.accentTextClass}`}>
                                {couponBenefit.dueNowFormatted} now
                              </span>{' '}
                              <span className="text-slate-500 font-normal">
                                ({couponBenefit.headline}; then {selectedPlan.formattedPrice}
                                {selectedPlan.isYearly ? '/year' : '/month'})
                              </span>
                            </>
                          ) : (
                            <>
                              {selectedPlan.formattedPrice}{' '}
                              <span className="text-slate-500 font-normal">
                                ({selectedPlan.id === 'educational'
                                  ? 'Free Edition'
                                  : selectedPlan.isLifetime
                                  ? 'One-time'
                                  : selectedPlan.isYearly
                                  ? 'Yearly'
                                  : 'Monthly'})
                              </span>
                            </>
                          )}
                        </span>
                      </div>
                      <div className="py-3 flex items-center justify-between gap-4">
                        <span className="text-slate-500 shrink-0">
                          {canPayNow ? 'Payment Gateway' : 'Launch Availability'}
                        </span>
                        <span className="font-medium text-slate-800 text-right inline-flex items-center gap-1.5">
                          {canPayNow ? (
                            <>
                              <CreditCard className="w-3.5 h-3.5 text-[#4338ca] shrink-0" aria-hidden="true" />
                              <span>Razorpay (UPI, Cards, NetBanking)</span>
                            </>
                          ) : (
                            <>
                              <Clock className="w-3.5 h-3.5 text-[#4338ca] shrink-0" aria-hidden="true" />
                              <span>31 Dec 2026, 00:00 IST</span>
                            </>
                          )}
                        </span>
                      </div>
                      {savedPurchase?.purchaseId && (
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <span className="text-slate-500 shrink-0">Reservation ID</span>
                          <span className="font-mono text-[11px] text-slate-600 text-right truncate max-w-[220px]">
                            {savedPurchase.purchaseId}
                          </span>
                        </div>
                      )}
                    </div>

                    {canPayNow ? (
                      <div className="flex items-center justify-between gap-3 px-0.5 text-[11px] text-slate-500">
                        <span>Instant license key issuance after payment confirmation.</span>
                        <a
                          href="https://razorpay.com"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-slate-600 hover:text-[#4338ca] underline underline-offset-2 shrink-0"
                        >
                          Secured by Razorpay
                        </a>
                      </div>
                    ) : (
                      <div className="px-0.5 text-[11px] text-slate-500">
                        <span>No payment is required now. Your license reservation is saved under your email &amp; Security Z-PIN.</span>
                      </div>
                    )}

                    {paymentError && (
                      <div
                        id="razorpay-payment-error"
                        role="alert"
                        className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-[8px] text-xs text-red-700"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{paymentError}</span>
                      </div>
                    )}

                    <div className="pt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0]">
                      <button
                        type="button"
                        disabled={isInitiatingPayment}
                        onClick={() => {
                          regenerateIdempotencyKey();
                          zPinRef.current = '';
                          setSavedPurchase(null);
                          setPaymentError('');
                          setCheckoutError('');
                          setCheckoutStep('account');
                        }}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Edit Details</span>
                      </button>

                      <div className="flex flex-wrap items-center justify-end gap-2.5 ml-auto">
                        <button
                          id="btn-reservation-back-to-pricing"
                          type="button"
                          disabled={isInitiatingPayment}
                          onClick={onClose}
                          className="secondary-btn font-semibold py-2.5 px-4 rounded-[8px] text-xs inline-flex items-center justify-center cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <span>Back to Pricing</span>
                        </button>

                        {canPayNow ? (
                          <button
                            id="btn-pay-with-razorpay"
                            type="button"
                            disabled={isInitiatingPayment}
                            onClick={handleLaunchRazorpayCheckout}
                            className="primary-btn text-white font-semibold py-2.5 px-5 rounded-[8px] text-xs inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm whitespace-nowrap shrink-0 disabled:opacity-75 disabled:cursor-not-allowed"
                          >
                            {isInitiatingPayment ? (
                              <>
                                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                <span>Opening Razorpay...</span>
                              </>
                            ) : (
                              <>
                                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {couponBenefit?.isEligible && couponBenefit.dueNowAmount === 0
                                    ? 'Activate Free First Period'
                                    : `Pay ${selectedPlan.formattedPrice} with Razorpay`}
                                </span>
                              </>
                            )}
                          </button>
                        ) : (
                          <button
                            id="btn-remind-me-launch-day"
                            type="button"
                            onClick={handleRemindMeOnLaunchDay}
                            className="primary-btn text-white font-semibold py-2.5 px-5 rounded-[8px] text-xs inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm whitespace-nowrap shrink-0"
                          >
                            <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Remind me on launch day</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Pre-Launch Reminder Succeeded Screen */}
                {checkoutStep === 'reminder-saved' && (
                  <div id="launch-reminder-success-screen" className="space-y-4 animate-fadeIn">
                    <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-[8px]">
                      <div className="w-8 h-8 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center shrink-0">
                        <Check className="w-4 h-4 stroke-[3]" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-emerald-950">
                          Succeeded — Launch Reminder Saved
                        </h4>
                        <p className="text-[11px] text-emerald-800">
                          Your {selectedPlan.name} license reservation is secured for launch day.
                        </p>
                      </div>
                    </div>

                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-[8px] px-4 divide-y divide-slate-200/80 text-xs">
                      <div className="py-2.5 flex items-center justify-between gap-4">
                        <span className="text-slate-500">Reserved Plan</span>
                        <span className="font-semibold text-slate-900">{selectedPlan.name}</span>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-4">
                        <span className="text-slate-500">Account Email</span>
                        <span className="font-medium text-slate-900 break-all">
                          {savedPurchase?.email || accountEmail}
                        </span>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-4">
                        <span className="text-slate-500">Business Name</span>
                        <span className="font-medium text-slate-900">
                          {savedPurchase?.businessName || accountBusiness}
                        </span>
                      </div>
                      {savedPurchase?.purchaseId && (
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <span className="text-slate-500">Reservation ID</span>
                          <span className="font-mono text-[11px] text-slate-600 truncate max-w-[220px]">
                            {savedPurchase.purchaseId}
                          </span>
                        </div>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-[8px] p-3 leading-relaxed">
                      Payments and license key activation will open on <b>31 December 2026 at 00:00 IST</b>. You can log in anytime under Account Login with your email and Security Z-PIN to view your reservation.
                    </p>

                    <div className="flex gap-2 pt-2">
                      <button
                        id="btn-reminder-view-countdown"
                        type="button"
                        onClick={() => {
                          onClose();
                          onViewCountdown?.();
                        }}
                        className="primary-btn flex-1 text-white py-2.5 px-4 rounded-[8px] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>View Launch Countdown</span>
                      </button>
                      <button
                        id="btn-reminder-done"
                        type="button"
                        onClick={onClose}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-2.5 px-5 rounded-[8px] text-xs font-semibold cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                )}

                {/* Processing State */}
                {checkoutStep === 'processing' && (
                  <div className="py-14 text-center space-y-4 animate-fadeIn">
                    <div className="w-10 h-10 border-3 border-[#4338ca] border-t-transparent rounded-full animate-spin mx-auto" />
                    <h4 className="text-sm font-semibold text-slate-900">
                      Verifying Payment &amp; Issuing License Key...
                    </h4>
                    <p className="text-xs text-slate-500 max-w-xs mx-auto">
                      Confirming your Razorpay transaction and binding your license key to {accountEmail}.
                    </p>
                  </div>
                )}

                {/* Failed State */}
                {checkoutStep === 'failed' && (
                  <div className="py-8 text-center space-y-4 animate-fadeIn">
                    <div className="w-10 h-10 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto">
                      <AlertCircle className="w-5 h-5" />
                    </div>
                    <h4 className="text-base font-semibold text-slate-900">
                      Payment Verification Failed
                    </h4>
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-[8px] p-3 max-w-sm mx-auto">
                      {checkoutError || 'Unable to verify payment and issue your license key.'}
                    </p>
                    <p className="text-[11px] text-slate-500 max-w-sm mx-auto">
                      No license key was issued. Your reservation remains saved in reserved status so you can retry now or log in later with your email and Security Z-PIN to complete payment.
                    </p>
                    <div className="flex items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCheckoutError('');
                          setPaymentError('');
                          setCheckoutStep(savedPurchase ? 'payment' : 'account');
                        }}
                        className="primary-btn text-white py-2 px-5 rounded-[8px] text-xs font-semibold cursor-pointer"
                      >
                        Try Again
                      </button>
                      <button
                        type="button"
                        onClick={onClose}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-2 px-4 rounded-[8px] text-xs font-semibold cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                )}

                {/* Dedicated Purchase-Success Screen */}
                {checkoutStep === 'success' && issuedLicense && (
                  <div id="purchase-success-screen" className="space-y-4 animate-fadeIn">
                    <div className="flex items-center gap-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-[8px]">
                      <div className="w-8 h-8 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center shrink-0">
                        <Check className="w-4 h-4 stroke-[3]" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-emerald-950">
                          Purchase Confirmed &amp; License Key Issued
                        </h4>
                        <p className="text-[11px] text-emerald-800">
                          Confirmation reference: {issuedLicense.paymentReference || 'Confirmed'}
                        </p>
                      </div>
                    </div>

                    {/* Purchase & Account Metadata Grid */}
                    <div className="grid grid-cols-2 gap-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-[8px] p-3.5 text-xs">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                          Plan Name
                        </span>
                        <span className="font-semibold text-slate-900">
                          {issuedLicense.planName}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                          Billing Duration
                        </span>
                        <span className="font-semibold text-slate-900 capitalize">
                          {issuedLicense.billingDuration}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                          Business Name
                        </span>
                        <span className="font-semibold text-slate-900 break-words">
                          {issuedLicense.businessName}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                          Licensed Email
                        </span>
                        <span className="font-semibold text-slate-900 break-all">
                          {issuedLicense.email}
                        </span>
                      </div>
                      <div className="col-span-2 pt-1 border-t border-slate-200/80 flex items-center justify-between">
                        <span className="text-[11px] text-slate-500 font-medium">Validity</span>
                        <span className="text-[11px] font-semibold text-slate-800">
                          {formatExpiryDisplay(issuedLicense)}
                        </span>
                      </div>
                    </div>

                    {/* License Activation Key Box (Disclosed only in this secure delivery flow) */}
                    {issuedLicense.activationKey ? (
                      <div className="bg-indigo-50/60 border border-[#C7C5FC] rounded-[8px] p-3.5 text-left space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold text-[#4338ca] uppercase tracking-wider">
                            License Activation Key (One-Time Display)
                          </span>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-[#E2E8F0] rounded-[6px] px-3 py-2.5">
                          <span
                            id="issued-license-key"
                            className="font-mono text-xs sm:text-sm font-bold text-[#4338ca] tracking-wide select-all break-all"
                          >
                            {issuedLicense.activationKey}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              id="btn-copy-issued-license-key"
                              type="button"
                              onClick={() => handleCopyLicense(issuedLicense.activationKey!)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedKey ? 'Copied' : 'Copy'}</span>
                            </button>
                            <button
                              id="btn-download-issued-license-txt"
                              type="button"
                              onClick={() => handleDownloadLicenseTxt(issuedLicense)}
                              className="px-2.5 py-1.5 bg-[#4338ca] hover:bg-[#3730a3] text-white rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              {downloadedTxt ? (
                                <Check className="w-3.5 h-3.5 text-emerald-300" />
                              ) : (
                                <FileText className="w-3.5 h-3.5" />
                              )}
                              <span>{downloadedTxt ? 'Downloaded' : 'Download .txt'}</span>
                            </button>
                          </div>
                        </div>
                        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-[6px] px-2.5 py-2 text-[11px] text-amber-900 leading-relaxed">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>
                            <b>Save or download this key now:</b> For security, this full license key will <b>not</b> be shown again after you close this screen.
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="bg-amber-50 border border-amber-200 rounded-[8px] p-3 text-xs text-amber-900">
                        Your license ({issuedLicense.licenseKeyHint || 'Issued'}) has been saved to your account. For security, the full activation key was only shown once at issuance.
                      </div>
                    )}

                    {/* Account-Bound Activation Instructions */}
                    <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-[8px] p-3 leading-relaxed space-y-1">
                      <p>
                        Enter this activation key during the first account &amp; license activation flow inside <b>ZenterPrime</b> to link the license to your customer account.
                      </p>
                      <p>
                        This key is bound to your email account (<b>{issuedLicense.email}</b>) and is not a standalone transferable device key. Once claimed, subsequent logins automatically retrieve your license.
                      </p>
                    </div>

                    {!isReleased && (
                      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200/70 rounded-[8px] px-3 py-2">
                        Your license key is safely recorded. The ZenterPrime {latestRelease.displayVersion} installer unlocks automatically on 31 December 2026 at 00:00 IST.
                      </p>
                    )}

                    <div className="flex gap-2 pt-1">
                      {isReleased ? (
                        <button
                          type="button"
                          onClick={handleDownloadExe}
                          className="primary-btn flex-1 text-white py-2.5 px-4 rounded-[8px] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download Setup.exe</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onViewCountdown?.();
                          }}
                          className="primary-btn flex-1 text-white py-2.5 px-4 rounded-[8px] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>View Launch Countdown</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onClose}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-700 py-2.5 px-4 rounded-[8px] text-xs font-semibold cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                )}

              </div>

              {/* Footer Note */}
              <div className="pt-4 mt-4 border-t border-slate-100 text-[11px] text-slate-400 flex items-center justify-between">
                <span>ZenterPrime {latestRelease.displayVersion} Licensing</span>
                <span>Supabase Account Sync</span>
              </div>
            </div>

          </div>
        )}

        {/* 3. CONTACT MODAL */}
        {activeModal === 'contact' && (
          <div className="p-8">
            <div className="mb-5">
              <span className="text-xs font-semibold text-[#4338ca] uppercase tracking-wider block mb-1">
                Help &amp; Inquiries
              </span>
              <h3 className="text-xl font-normal text-slate-900">
                Contact ZenterPrime Support
              </h3>
            </div>
            {contactSubmitted ? (
              <div className="text-center py-4">
                <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto mb-2" />
                <h4 className="text-sm font-normal text-slate-900">Message Submitted</h4>
                <button
                  onClick={() => { setContactSubmitted(false); onClose(); }}
                  className="mt-4 bg-[#4338ca] text-white px-4 py-2 rounded-[6px] text-xs font-semibold"
                >
                  Done
                </button>
              </div>
            ) : (
              <form 
                onSubmit={(e) => { e.preventDefault(); setContactSubmitted(true); }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Your Name</label>
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="w-full bg-[#FCFDFE] border border-[#E5E7EB] rounded-[6px] px-3 py-2 text-slate-900 focus:outline-none focus:border-[#4338ca]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="w-full bg-[#FCFDFE] border border-[#E5E7EB] rounded-[6px] px-3 py-2 text-slate-900 focus:outline-none focus:border-[#4338ca]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Message</label>
                  <textarea
                    rows={3}
                    required
                    value={contactMessage}
                    onChange={(e) => setContactMessage(e.target.value)}
                    className="w-full bg-[#FCFDFE] border border-[#E5E7EB] rounded-[6px] px-3 py-2 text-slate-900 focus:outline-none focus:border-[#4338ca]"
                  />
                </div>
                <button
                  type="submit"
                  className="primary-btn w-full text-white font-semibold py-2.5 px-4 rounded-[6px] cursor-pointer"
                >
                  Send Inquiry
                </button>
              </form>
            )}
          </div>
        )}

        {/* PRIVACY POLICY MODAL */}
        {activeModal === 'privacy' && (
          <div className="p-6 sm:p-8 max-h-[80vh] overflow-y-auto text-left">
            <h3 className="text-xl font-bold text-slate-900 mb-2">
              Privacy Policy
            </h3>
            <p className="text-xs text-slate-500 mb-6 font-medium">
              ZenterPrime · Last updated: 18 October 2026
            </p>

            <div className="space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed font-sans">
              <h4 className="font-bold text-slate-900 text-sm mt-4">About this policy</h4>
              <p>
                This Privacy Policy explains how ZenterPrime collects, uses, stores and handles information when you use the ZenterPrime accounting software, including its web-based application and, where applicable, its desktop edition.
              </p>
              <p>
                ZenterPrime is designed to help businesses manage accounting and day-to-day business records. Those records may contain information about the business itself, its owners, employees, customers, suppliers and other individuals. This policy covers information processed through the application and the services it relies on.
              </p>
              <p>
                Using accounting software involves handling information that may be commercially confidential or personally identifiable. We aim to explain what that means in practical terms rather than hide it behind broad legal language.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Information you provide</h4>
              <p>
                When you create an account or use the application, you may provide information such as your email address, business details, company name, tax registration details and other information required to configure your account.
              </p>
              <p>You may also enter or import business records, including:</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Customer and supplier names, contact details, addresses and tax identification numbers.</li>
                <li>Sales invoices, purchase bills, transaction dates, item descriptions, quantities, prices, discounts and totals.</li>
                <li>Stock records, product information, opening balances and inventory movements.</li>
                <li>Cashbook entries, payment and receipt records, outstanding balances and other accounting information.</li>
                <li>Tax records, duties, financial summaries and reports.</li>
                <li>Information contained in files imported into the application.</li>
              </ul>
              <p>
                The information stored in your account depends on which features you use and what you choose to enter or import. Business records may contain personal information about people other than the account holder.
              </p>
              <p>
                You are responsible for ensuring that you have the necessary authority to enter and process information belonging to your customers, suppliers, employees or other individuals.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Account and authentication information</h4>
              <p>
                ZenterPrime uses account authentication to control access to the application. Depending on the version and features you use, this may involve your email address, authentication credentials, account identifiers and security-related information.
              </p>
              <p>
                The application may also use a security PIN, browser verification information or device and licence identifiers for account protection, device verification or licence management. The exact information involved depends on the feature and version being used.
              </p>
              <p>
                You should keep your credentials and security PIN confidential. Anyone who gains access to an authorised session or device may be able to access information available through that session.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Information stored on your device</h4>
              <p>
                Some application information may be stored locally in your browser or on your computer so that the application can operate and retain the information needed for its features.
              </p>
              <p>
                The web application uses browser storage, including IndexedDB, for certain application and verification data. Depending on the implementation, locally stored information may include records, settings, identifiers or other data required by the application.
              </p>
              <p>
                The desktop edition is intended to support local-first operation and may use a local database and a synchronisation queue to manage changes before they are synchronised with a server.
              </p>
              <p>
                The exact information stored locally, how long it remains there and whether it is encrypted at rest must be confirmed for each edition.
              </p>
              <p>
                Clearing browser data, uninstalling the application or removing local files may affect locally stored information. These actions do not necessarily delete information already synchronised to a server or retained in a backup.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Information stored on servers</h4>
              <p>
                The web application uses Supabase services for account authentication and database operations. Information submitted through the web application may therefore be transmitted to and stored on the relevant Supabase infrastructure.
              </p>
              <p>
                Server-side storage may include account-related information, business records, application settings, security or verification records and other information required by the features you use.
              </p>
              <p>
                The information held by the server depends on the application&apos;s database structure and the way each feature is implemented. Local storage and server storage are not necessarily identical.
              </p>
              <p>
                Supabase may process information as a service provider under its own infrastructure, security, privacy and service terms. Its role and the applicable processing arrangements should be reviewed alongside this policy.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">How we use information</h4>
              <p>Information processed through ZenterPrime may be used to:</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Create and maintain user accounts.</li>
                <li>Authenticate users and manage access to the application.</li>
                <li>Create, display, calculate, update and organise accounting and inventory records.</li>
                <li>Generate reports and support data import and export.</li>
                <li>Synchronise records between local storage and server storage where that functionality is implemented.</li>
                <li>Verify devices, manage licences and apply applicable access restrictions.</li>
                <li>Diagnose errors, maintain application functionality and protect against unauthorised access.</li>
                <li>Respond to support requests and address technical problems.</li>
                <li>Meet legal obligations where applicable.</li>
              </ul>
              <p>
                Information should not be treated as being used for every purpose listed above merely because a feature is planned. Actual use depends on the functionality implemented in the version you are using.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Data sharing and service providers</h4>
              <p>
                ZenterPrime may rely on third-party infrastructure or service providers to operate parts of the application. For example, the web application uses Supabase for authentication and database services.
              </p>
              <p>
                Where a service provider processes information on behalf of ZenterPrime, the information made available to that provider depends on the service and its configuration.
              </p>
              <p>
                Where a payment request is proceed, the information and the payment details process via third party service used Razorpay integration, and information related to payment and card detailed are not saved by ZenterPrime to it&apos;s database. Payment failures or errors during payments may occur by the third-party payment provider and in that cases, ZenterPrime won&apos;t be responsible.
              </p>
              <p>
                We should not claim that information is never shared with third parties until the application&apos;s integrations and operational arrangements have been reviewed.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Data security</h4>
              <p>
                Access to accounting information should be restricted to authorised users. ZenterPrime&apos;s security measures may include authentication, access controls, database permissions, device verification and other safeguards, depending on the edition and feature.
              </p>
              <p>
                No internet-connected service or local device can be guaranteed to be completely secure. The effectiveness of a safeguard depends on its implementation and configuration.
              </p>
              <p>
                ZenterPrime accounts are strictly being told to setup their account&apos;s PIN, if the PIN is not setup or the account used or may have use in future by attackers will not have the responsibility of ZenterPrime as per our security terms October 2026.
              </p>
              <p>
                Users should protect their account credentials and devices, restrict access to authorised people and maintain appropriate backups of important business records.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Data retention and deletion</h4>
              <p>
                Information may remain on a device or server for as long as it is needed to operate the application, maintain accounting records, manage an account or licence, resolve disputes, meet legal obligations or maintain required backups.
              </p>
              <p>
                Deleting a record from the application may not automatically remove every related copy, synchronised record, log or backup. The effect of deletion depends on the relevant feature and storage system.
              </p>
              <p>
                Account deletion feature is not built yet for ZenterPrime&apos;s 7.4 Desktop and Web edition, once an account created can&apos;t be deleted in 7.4 Desktop or Web edition. Future updates may change the policy rules of account safety and deletion features.
              </p>
              <p>
                Users should not assume that uninstalling the application or signing out deletes their server-side account or business records.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Your responsibilities and choices</h4>
              <p>
                You are responsible for the accuracy of the information you enter, the people to whom you grant access and the lawful handling of personal information contained in your business records.
              </p>
              <p>
                Where the application provides editing, export or deletion features, you can use those features to manage the relevant information. The availability and effect of each action may differ between locally stored and server-stored records.
              </p>
              <p>
                You may contact ZenterPrime to ask about personal information associated with your account, request access or correction where applicable, or raise a concern about how information is handled. Any request will be handled in accordance with applicable law and the application&apos;s verified capabilities.
              </p>
              <p>
                All the account and business data accuracy and mistakes strongly refers to account holder where ZenterPrime won&apos;t take responsibility of GSTR reports mismatches, or any government issues happened by the invoice issuer.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Children&apos;s information</h4>
              <p>
                ZenterPrime is intended for business accounting and related commercial use, not as a service directed at children. If you believe that personal information has been submitted through the application inappropriately, you may contact us so the matter can be reviewed.
              </p>
              <p>
                The age restrictions or face verifications won&apos;t be used by ZenterPrime.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Changes to this policy</h4>
              <p>
                This policy may be updated when the application&apos;s features, data practices or legal obligations change. The revised version will state its updated date. Where required by applicable law, users will be notified of material changes or asked to provide consent.
              </p>

              <h4 className="font-bold text-slate-900 text-sm mt-4">Contact</h4>
              <p>For privacy questions, data requests or concerns about the handling of information through ZenterPrime, contact:</p>
              <p>
                Business or legal entity: ZenterPrime Solutions, India<br />
                Privacy contact email: zenterprime.solutions@gmail.com
              </p>

              <hr className="my-4 border-slate-200" />
              <p className="text-[11px] text-slate-400 italic">
                Publication note : This is a working draft, not a verified description of every current data practice. Complete the marked verification items against the actual application, backend configuration, third-party services and data-retention arrangements. Confirm the responsible legal entity and contact details, and obtain an appropriate legal review before publishing.
              </p>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-200">
              <button
                onClick={onClose}
                className="w-full bg-[#4338ca] hover:bg-[#3730a3] text-white text-xs font-semibold py-2.5 rounded-[6px] cursor-pointer transition-colors"
              >
                Close Privacy Policy
              </button>
            </div>
          </div>
        )}

        {/* ABOUT & TERMS MODALS */}
        {(activeModal === 'about' || activeModal === 'terms') && (
          <div className="p-8">
            <h3 className="text-xl font-normal text-slate-900 mb-4 capitalize">
              {activeModal} - ZenterPrime
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed mb-6">
              ZenterPrime Solutions provides offline-first Windows accounting software for Indian retailers.
            </p>
            <button
              onClick={onClose}
              className="w-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-slate-800 text-xs font-semibold py-2.5 rounded-[6px]"
            >
              Close
            </button>
          </div>
        )}

      </div>
    </div>
  );
};

export default Modals;
