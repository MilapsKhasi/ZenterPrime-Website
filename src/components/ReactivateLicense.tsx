import React, { useState } from 'react';
import { ArrowRight, Bell, Check, CreditCard, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { type AccountLicenseSummary } from '../lib/supabase';
import {
  loginCustomerAccount,
  verifyLicenseAccessWithKey,
  type ReservedAccountPurchase,
} from '../lib/licensingClient';
import {
  getLaunchReminderEnabled,
  setLaunchReminderEnabled,
} from '../lib/launchReminder';
import { type AppReleaseInfo, DEFAULT_APP_RELEASE } from '../config/releaseConfig';
import { SeoHead } from './SeoHead';
import { getPageSeoByPath } from '../config/seoConfig';

interface ReactivateLicenseProps {
  isReleased?: boolean;
  latestRelease?: AppReleaseInfo;
  onBackToHome?: () => void;
  onNavigateToPricing?: () => void;
  onContactSupport?: () => void;
  onResumeReservationPayment?: (reservation: ReservedAccountPurchase, zPin: string) => void;
}

type AuthMode = 'account' | 'license-key';

export const ReactivateLicense: React.FC<ReactivateLicenseProps> = ({
  isReleased = false,
  latestRelease = DEFAULT_APP_RELEASE,
  onResumeReservationPayment,
}) => {
  const [authMode, setAuthMode] = useState<AuthMode>('account');

  // Account Login (Email + Security Z-PIN)
  const [email, setEmail] = useState('');
  const [zPin, setZPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verified, setVerified] = useState(false);
  const [licenses, setLicenses] = useState<AccountLicenseSummary[]>([]);
  const [pendingReservations, setPendingReservations] = useState<ReservedAccountPurchase[]>([]);
  const [reminderToggles, setReminderToggles] = useState<Record<string, boolean>>({});
  const [errorMessage, setErrorMessage] = useState('');

  // License Key Verification (Email + License Key -> matched against SHA-256 in licenses table)
  const [keyEmail, setKeyEmail] = useState('');
  const [licenseKeyInput, setLicenseKeyInput] = useState('');
  const [verifyingKey, setVerifyingKey] = useState(false);
  const [verifiedLicenseAccess, setVerifiedLicenseAccess] = useState<AccountLicenseSummary | null>(null);
  const [keyErrorMessage, setKeyErrorMessage] = useState('');

  const handleToggleLaunchReminder = (res: ReservedAccountPurchase) => {
    const current = reminderToggles[res.purchaseId] ?? getLaunchReminderEnabled(res.purchaseId, res.email);
    const next = !current;
    setLaunchReminderEnabled(res.purchaseId, next, res.email);
    setReminderToggles((prev) => ({ ...prev, [res.purchaseId]: next }));
  };

  const handleVerifyAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPin = zPin.trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setErrorMessage('Please enter your 4 to 6 digit Security Z-PIN.');
      return;
    }

    setErrorMessage('');
    setLoading(true);

    try {
      const result = await loginCustomerAccount({ email: cleanEmail, zPin: cleanPin });
      setLoading(false);

      if (result.success && (result.licenses.length > 0 || result.pendingReservations.length > 0)) {
        setLicenses(result.licenses);
        setPendingReservations(result.pendingReservations);
        const initialReminders: Record<string, boolean> = {};
        for (const res of result.pendingReservations) {
          initialReminders[res.purchaseId] = getLaunchReminderEnabled(res.purchaseId, res.email);
        }
        setReminderToggles(initialReminders);
        setVerified(true);
      } else if (result.success) {
        setVerified(false);
        setLicenses([]);
        setPendingReservations([]);
        setErrorMessage('No paid license or pending reservation was found for this email account.');
      } else {
        setVerified(false);
        setLicenses([]);
        setPendingReservations([]);
        setErrorMessage(result.error || 'Unable to verify account credentials.');
      }
    } catch (err: unknown) {
      setLoading(false);
      setVerified(false);
      setLicenses([]);
      setPendingReservations([]);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to connect to license service. Please try again.'
      );
    }
  };

  const handleVerifyLicenseKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = keyEmail.trim().toLowerCase();
    const cleanKey = licenseKeyInput.trim().toUpperCase();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      setKeyErrorMessage('Please enter your registered email address.');
      return;
    }
    if (cleanKey.length < 12) {
      setKeyErrorMessage('Please enter a valid ZenterPrime license key.');
      return;
    }

    setKeyErrorMessage('');
    setVerifiedLicenseAccess(null);
    setVerifyingKey(true);

    try {
      const result = await verifyLicenseAccessWithKey({
        email: cleanEmail,
        licenseKey: cleanKey,
      });
      setVerifyingKey(false);

      if (result.success && result.authorized && result.license) {
        setVerifiedLicenseAccess(result.license);
      } else {
        setKeyErrorMessage(
          result.error || 'No paid license matches this email address and license key.'
        );
      }
    } catch (err: unknown) {
      setVerifyingKey(false);
      setKeyErrorMessage(
        err instanceof Error ? err.message : 'Unable to verify license key right now.'
      );
    }
  };

  const formatExpiry = (lic: AccountLicenseSummary) => {
    if (lic.billingDuration === 'lifetime' || !lic.expiresAt) {
      return 'Lifetime (No Expiration)';
    }
    const parsed = new Date(lic.expiresAt);
    if (Number.isNaN(parsed.getTime())) return lic.expiresAt;
    return `Valid until ${parsed.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}`;
  };

  const formatAmountFromPaise = (paise: number | null) => {
    if (!paise || paise <= 0) return '';
    return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
  };

  const reactivateSeo = getPageSeoByPath('/reactivate', false, latestRelease);

  return (
    <div className="flex-1 bg-white min-h-[calc(100vh-70px)] flex flex-col items-center pt-16 sm:pt-24 pb-28 px-4">
      <SeoHead
        pageName={reactivateSeo.pageName}
        description={reactivateSeo.description}
        structuredData={reactivateSeo.structuredData}
      />

      <h1 className="text-2xl sm:text-[32px] font-normal text-[#111827] tracking-tight text-center mb-3">
        Account Login &amp; License Access
      </h1>
      <p className="text-xs sm:text-sm text-slate-500 text-center max-w-md mb-7">
        {isReleased
          ? 'Sign in to check your active license, complete a reserved payment, or verify access with your license key.'
          : 'Sign in to view your reserved licenses, manage your launch-day reminder, or verify an issued license key.'}
      </p>

      <div className="w-full max-w-[440px] mx-auto">
        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-[8px] mb-6">
          <button
            type="button"
            id="tab-account-login"
            onClick={() => setAuthMode('account')}
            className={`py-2 px-3 text-xs font-medium rounded-[6px] transition-colors cursor-pointer ${
              authMode === 'account'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Account Login (Z-PIN)
          </button>
          <button
            type="button"
            id="tab-verify-license-key"
            onClick={() => setAuthMode('license-key')}
            className={`py-2 px-3 text-xs font-medium rounded-[6px] transition-colors cursor-pointer ${
              authMode === 'license-key'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Enter License Key
          </button>
        </div>

        {/* Mode 1: Account Login (Paid Licenses + Reserved Purchases) */}
        {authMode === 'account' && (
          <>
            <form onSubmit={handleVerifyAccount} className="w-full space-y-3">
              <div className="relative flex items-center">
                <input
                  id="reactivate-email-input"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (verified) setVerified(false);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Enter registered email"
                  className={`w-full h-11 px-4 text-sm text-slate-900 rounded-[6px] bg-white transition-colors outline-none ${
                    verified
                      ? 'border border-[#10b981] pr-28 ring-0'
                      : 'border border-[#D1D5DB] focus:border-[#4338ca]'
                  }`}
                />

                {verified && (
                  <div
                    id="email-verified-badge"
                    className="absolute right-2.5 flex items-center gap-1 bg-[#10b981] text-white text-xs font-medium px-2.5 py-1 rounded-[4px] select-none pointer-events-none"
                  >
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>Verified</span>
                  </div>
                )}
              </div>

              <div className="relative flex items-center">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                <input
                  id="reactivate-zpin-input"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  pattern="\d{4,6}"
                  maxLength={6}
                  required
                  value={zPin}
                  onChange={(e) => {
                    setZPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (verified) setVerified(false);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Enter 4–6 digit Security Z-PIN"
                  className="w-full h-11 pl-10 pr-10 text-sm text-slate-900 rounded-[6px] bg-white border border-[#D1D5DB] focus:border-[#4338ca] transition-colors outline-none font-mono tracking-widest"
                />
                <button
                  type="button"
                  onClick={() => setShowPin(!showPin)}
                  className="absolute right-3 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPin ? 'Hide Security Z-PIN' : 'Show Security Z-PIN'}
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {errorMessage && (
                <p className="text-xs text-red-500 pl-1">
                  {errorMessage}
                </p>
              )}

              <button
                id="verify-email-button"
                type="submit"
                disabled={loading}
                className="w-full h-11 bg-[#4338ca] hover:bg-[#5B21B6] text-white text-sm font-medium rounded-[6px] transition-colors flex items-center justify-center cursor-pointer active:scale-[0.99] disabled:opacity-80"
              >
                {loading ? (
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Signing in...</span>
                  </div>
                ) : (
                  <span>Sign In &amp; Check Account</span>
                )}
              </button>
            </form>

            {/* Pending Reserved Accounts (from incomplete/failed payments) */}
            {verified && pendingReservations.length > 0 && (
              <div className="mt-8 animate-in fade-in duration-200">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-700 mb-3">
                  Reserved Plan(s) — Payment Pending
                </h2>
                <div className="space-y-3">
                  {pendingReservations.map((res) => {
                    const remindEnabled =
                      reminderToggles[res.purchaseId] ??
                      getLaunchReminderEnabled(res.purchaseId, res.email);
                    return (
                      <div
                        key={res.purchaseId}
                        className="bg-amber-50/60 border border-amber-200 rounded-[8px] p-4 sm:p-5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs sm:text-sm text-slate-900 font-semibold">
                            {res.planName}
                          </p>
                          <span className="text-[11px] font-semibold uppercase text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                            {res.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">
                          {res.businessName} · {res.email}
                        </p>
                        {res.expectedAmountPaise ? (
                          <p className="text-xs font-medium text-slate-800 mt-2">
                            Reserved Plan Price: {formatAmountFromPaise(res.expectedAmountPaise)}
                          </p>
                        ) : null}

                        {isReleased && onResumeReservationPayment ? (
                          <button
                            type="button"
                            onClick={() => onResumeReservationPayment(res, zPin.trim())}
                            className="mt-3.5 w-full primary-btn text-white py-2.5 px-4 rounded-[6px] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>Complete Payment</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <div className="mt-3.5 pt-3 border-t border-amber-200/80 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 text-xs text-slate-700">
                              <Bell className={`w-3.5 h-3.5 shrink-0 ${remindEnabled ? 'text-[#4338ca]' : 'text-slate-400'}`} />
                              <div>
                                <span className="font-medium text-slate-900 block">
                                  Remind me on launch day
                                </span>
                                {remindEnabled && (
                                  <span className="text-[11px] text-emerald-700 block">
                                    Reminder saved for 31 Dec 2026, 00:00 IST
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={remindEnabled}
                              aria-label="Remind me on launch day"
                              onClick={() => handleToggleLaunchReminder(res)}
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                remindEnabled ? 'bg-[#4338ca]' : 'bg-slate-300'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                                  remindEnabled ? 'translate-x-5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Paid Licenses */}
            {verified && licenses.length > 0 && (
              <div className="mt-8 animate-in fade-in duration-200">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] mb-3">
                  Active / Paid License(s)
                </h2>

                <div className="space-y-3.5">
                  {licenses.map((lic, index) => (
                    <div
                      key={lic.licenseId || index}
                      className="bg-white border border-[#E5E7EB] rounded-[8px] p-4 sm:p-5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs sm:text-sm text-slate-700 font-medium">
                          {lic.planName}
                        </p>
                        <span className="text-[11px] font-semibold uppercase text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                          {lic.licenseStatus.replace('_', ' ')}
                        </span>
                      </div>
                      {lic.businessName && (
                        <p className="text-xs text-slate-500 mt-1">{lic.businessName}</p>
                      )}
                      <p className="text-sm font-semibold font-mono text-[#4338ca] tracking-wide mt-2">
                        {lic.licenseKeyHint || 'Account-Bound License'}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1.5">
                        {formatExpiry(lic)}
                      </p>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500 mt-3 leading-relaxed">
                  For security, raw license keys are stored as SHA-256 hashes. Enter your email and license key in the &ldquo;Enter License Key&rdquo; tab or inside ZenterPrime desktop to enter the application with your plan.
                </p>
              </div>
            )}
          </>
        )}

        {/* Mode 2: Verify Email + License Key against licenses table */}
        {authMode === 'license-key' && (
          <>
            <form onSubmit={handleVerifyLicenseKey} className="w-full space-y-3">
              <div>
                <input
                  id="verify-key-email-input"
                  type="email"
                  required
                  value={keyEmail}
                  onChange={(e) => {
                    setKeyEmail(e.target.value);
                    if (keyErrorMessage) setKeyErrorMessage('');
                  }}
                  placeholder="Enter registered email"
                  className="w-full h-11 px-4 text-sm text-slate-900 rounded-[6px] bg-white border border-[#D1D5DB] focus:border-[#4338ca] transition-colors outline-none"
                />
              </div>

              <div className="relative flex items-center">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                <input
                  id="verify-key-input"
                  type="text"
                  required
                  value={licenseKeyInput}
                  onChange={(e) => {
                    setLicenseKeyInput(e.target.value.toUpperCase());
                    if (keyErrorMessage) setKeyErrorMessage('');
                  }}
                  placeholder="ZP74-SY-XXXX-XXXX-XXXX-XXXX"
                  className="w-full h-11 pl-10 pr-4 text-sm text-slate-900 rounded-[6px] bg-white border border-[#D1D5DB] focus:border-[#4338ca] transition-colors outline-none font-mono tracking-wide uppercase"
                />
              </div>

              {keyErrorMessage && (
                <p className="text-xs text-red-500 pl-1">
                  {keyErrorMessage}
                </p>
              )}

              <button
                id="btn-verify-license-key-submit"
                type="submit"
                disabled={verifyingKey}
                className="w-full h-11 bg-[#4338ca] hover:bg-[#5B21B6] text-white text-sm font-medium rounded-[6px] transition-colors flex items-center justify-center cursor-pointer active:scale-[0.99] disabled:opacity-80"
              >
                {verifyingKey ? (
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Verifying License Key...</span>
                  </div>
                ) : (
                  <span>Verify License &amp; Enter Plan</span>
                )}
              </button>
            </form>

            {verifiedLicenseAccess && (
              <div
                id="verified-license-access-card"
                className="mt-8 bg-emerald-50/70 border border-emerald-200 rounded-[8px] p-5 space-y-3 animate-in fade-in duration-200"
              >
                <div className="flex items-center gap-2.5 text-emerald-900">
                  <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold">License Verified &amp; Access Granted</h3>
                    <p className="text-xs text-emerald-800">
                      Matched {verifiedLicenseAccess.email} in database
                    </p>
                  </div>
                </div>
                <div className="bg-white border border-emerald-200/80 rounded-[6px] p-3.5 text-xs space-y-1.5">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Active Plan</span>
                    <span className="font-semibold text-[#4338ca]">
                      {verifiedLicenseAccess.planName}
                    </span>
                  </div>
                  {verifiedLicenseAccess.businessName && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Business</span>
                      <span className="font-medium text-slate-900">
                        {verifiedLicenseAccess.businessName}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Status</span>
                    <span className="font-semibold text-emerald-700 uppercase">
                      {verifiedLicenseAccess.licenseStatus}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Validity</span>
                    <span className="font-medium text-slate-800">
                      {formatExpiry(verifiedLicenseAccess)}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default ReactivateLicense;
