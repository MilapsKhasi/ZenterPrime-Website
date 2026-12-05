import React, { useState } from 'react';
import { Check, Eye, EyeOff, Lock } from 'lucide-react';
import { type AccountLicenseSummary } from '../lib/supabase';
import { fetchAccountLicenseSummaries } from '../lib/licensingClient';
import { type AppReleaseInfo, DEFAULT_APP_RELEASE } from '../config/releaseConfig';
import { SeoHead } from './SeoHead';
import { getPageSeoByPath } from '../config/seoConfig';

interface ReactivateLicenseProps {
  latestRelease?: AppReleaseInfo;
  onBackToHome?: () => void;
  onNavigateToPricing?: () => void;
  onContactSupport?: () => void;
}

export const ReactivateLicense: React.FC<ReactivateLicenseProps> = ({
  latestRelease = DEFAULT_APP_RELEASE,
}) => {
  const [email, setEmail] = useState('');
  const [zPin, setZPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verified, setVerified] = useState(false);
  const [licenses, setLicenses] = useState<AccountLicenseSummary[]>([]);
  const [errorMessage, setErrorMessage] = useState('');

  const handleVerify = async (e: React.FormEvent) => {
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
      const result = await fetchAccountLicenseSummaries({ email: cleanEmail, zPin: cleanPin });
      setLoading(false);

      if (result.success && result.licenses.length > 0) {
        setLicenses(result.licenses);
        setVerified(true);
      } else if (result.success && result.licenses.length === 0) {
        setVerified(false);
        setLicenses([]);
        setErrorMessage('No verified license found for this email account.');
      } else {
        setVerified(false);
        setLicenses([]);
        setErrorMessage(result.error || 'Unable to verify account credentials.');
      }
    } catch (err: unknown) {
      setLoading(false);
      setVerified(false);
      setLicenses([]);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to connect to license service. Please try again.'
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

  const reactivateSeo = getPageSeoByPath('/reactivate', false, latestRelease);

  return (
    <div className="flex-1 bg-white min-h-[calc(100vh-70px)] flex flex-col items-center pt-16 sm:pt-24 pb-28 px-4">
      <SeoHead
        pageName={reactivateSeo.pageName}
        description={reactivateSeo.description}
        structuredData={reactivateSeo.structuredData}
      />
      {/* Centered Heading */}
      <h1 className="text-2xl sm:text-[32px] font-normal text-[#111827] tracking-tight text-center mb-8">
        Check Account License Status
      </h1>

      {/* Main Container - 400px width */}
      <div className="w-full max-w-[400px] mx-auto">
        <form onSubmit={handleVerify} className="w-full space-y-3">
          {/* Email input field with Verified badge */}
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

          {/* Security Z-PIN input */}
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

          {/* Verify Account button */}
          <button
            id="verify-email-button"
            type="submit"
            disabled={loading}
            className="w-full h-11 bg-[#4338ca] hover:bg-[#5B21B6] text-white text-sm font-medium rounded-[6px] transition-colors flex items-center justify-center cursor-pointer active:scale-[0.99] disabled:opacity-80"
          >
            {loading ? (
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Verifying...</span>
              </div>
            ) : (
              <span>Verify &amp; Check License Status</span>
            )}
          </button>
        </form>

        {/* Available Licenses Section (Never exposes raw activation keys) */}
        {verified && licenses.length > 0 && (
          <div className="mt-9 sm:mt-10 animate-in fade-in duration-200">
            <h2 className="text-sm font-normal text-[#6B7280] mb-3">
              Account License(s)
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
              For security, full activation keys are only displayed once during purchase confirmation. If your license is already active, simply sign in to ZenterPrime with {email.trim().toLowerCase()} to retrieve it automatically.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default ReactivateLicense;
