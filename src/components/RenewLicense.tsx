import React, { useState } from 'react';
import {
  Search,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Calendar,
  ShieldCheck,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  HelpCircle,
  Lock,
  Eye,
  EyeOff,
} from 'lucide-react';
import { type AccountLicenseSummary } from '../lib/supabase';
import {
  fetchAccountLicenseSummaries,
  renewAccountLicenseDirectly,
  type IssuedLicenseDelivery,
} from '../lib/licensingClient';
import { type AppReleaseInfo, DEFAULT_APP_RELEASE } from '../config/releaseConfig';
import { SeoHead } from './SeoHead';
import { getPageSeoByPath } from '../config/seoConfig';

interface RenewLicenseProps {
  isReleased: boolean;
  latestRelease?: AppReleaseInfo;
  onBackToHome: () => void;
  onNavigateToPricing: () => void;
}

function getRenewalPriceLabel(lic: AccountLicenseSummary): string {
  if (lic.amountInr && lic.amountInr > 0) {
    return `₹${lic.amountInr.toLocaleString('en-IN')}`;
  }
  if (lic.plan === 'professional') {
    return lic.billingDuration === 'yearly' ? '₹9,999' : '₹999';
  }
  return lic.billingDuration === 'yearly' ? '₹4,999' : '₹499';
}

function formatDateDisplay(iso: string | null, billingDuration: string | null): string {
  if (billingDuration === 'lifetime' || !iso) {
    return 'Lifetime (No Expiration)';
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export const RenewLicense: React.FC<RenewLicenseProps> = ({
  isReleased,
  latestRelease = DEFAULT_APP_RELEASE,
  onBackToHome,
  onNavigateToPricing,
}) => {
  const [email, setEmail] = useState('');
  const [zPin, setZPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [licenses, setLicenses] = useState<AccountLicenseSummary[]>([]);
  const [searchError, setSearchError] = useState('');

  // Renewal processing state
  const [renewingId, setRenewingId] = useState<string | null>(null);
  const [renewalSuccess, setRenewalSuccess] = useState<IssuedLicenseDelivery | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPin = zPin.trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      setSearchError('Please enter a valid registered email address.');
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setSearchError('Please enter your 4 to 6 digit Security Z-PIN.');
      return;
    }

    setSearchError('');
    setRenewalSuccess(null);
    setLoading(true);

    const result = await fetchAccountLicenseSummaries({ email: cleanEmail, zPin: cleanPin });
    setLoading(false);
    setSearched(true);

    if (result.success) {
      setLicenses(result.licenses);
    } else {
      setLicenses([]);
      setSearchError(result.error || 'Unable to verify credentials.');
    }
  };

  const handleRenewPayment = async (license: AccountLicenseSummary) => {
    const cleanEmail = (license.email || email).trim().toLowerCase();
    const cleanPin = zPin.trim();
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setSearchError('Please keep your 4–6 digit Security Z-PIN entered to authorize renewal.');
      return;
    }

    setRenewingId(license.licenseId);
    setSearchError('');

    try {
      const renewed = await renewAccountLicenseDirectly({
        email: cleanEmail,
        zPin: cleanPin,
        licenseId: license.licenseId,
      });

      setRenewingId(null);
      setRenewalSuccess(renewed);
      setLicenses((prev) =>
        prev.map((item) =>
          item.licenseId === license.licenseId
            ? {
                ...item,
                expiresAt: renewed.expiresAt,
                licenseStatus: renewed.licenseStatus,
              }
            : item
        )
      );
    } catch (err: unknown) {
      setRenewingId(null);
      setSearchError(err instanceof Error ? err.message : 'Unable to renew license.');
    }
  };

  const renewSeo = getPageSeoByPath('/renew', isReleased, latestRelease);

  if (!isReleased) {
    return (
      <div className="py-16 sm:py-24 px-4 sm:px-6 lg:px-8 max-w-2xl mx-auto">
        <SeoHead
          pageName={renewSeo.pageName}
          description={renewSeo.description}
          structuredData={renewSeo.structuredData}
        />
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-8 sm:p-10 text-center space-y-4">
          <div className="w-12 h-12 bg-indigo-50 text-[#4338ca] rounded-2xl flex items-center justify-center mx-auto">
            <RefreshCw className="w-6 h-6" />
          </div>
          <h1 className="text-xl sm:text-2xl font-normal text-slate-950 tracking-tight">
            Renewals Open at Launch
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            Support subscription renewals are not active before launch and will enable automatically on <b>31 December 2026 at 00:00:00 IST</b>.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onBackToHome}
              className="primary-btn text-white px-6 py-2.5 rounded-[8px] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Home</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto">
      <SeoHead
        pageName={renewSeo.pageName}
        description={renewSeo.description}
        structuredData={renewSeo.structuredData}
      />

      {/* Back button */}
      <button
        onClick={onBackToHome}
        className="inline-flex items-center gap-2 text-sm text-slate-600 hover:text-[#3b28cc] font-medium mb-8 cursor-pointer group transition-colors"
      >
        <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
        <span>Back to Home</span>
      </button>

      {/* Main Container Card */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-10">
        {/* Header */}
        <div className="text-center max-w-xl mx-auto mb-10">
          <div className="w-14 h-14 bg-purple-50 text-[#3b28cc] rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-2xs">
            <RefreshCw className="w-7 h-7" />
          </div>
          <h1 className="text-2xl sm:text-4xl font-normal text-slate-950 tracking-tight">
            Renew ZenterPrime License
          </h1>
          <p className="text-sm sm:text-base text-slate-600 font-normal mt-2">
            Extend your Standard (₹499/mo · ₹4,999/yr) or Professional (₹999/mo · ₹9,999/yr) subscription seamlessly on your account.
          </p>
        </div>

        {/* Search by registered email + Security Z-PIN */}
        <form onSubmit={handleSearch} className="max-w-xl mx-auto mb-10 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-7">
              <label
                htmlFor="renew-email-input"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
              >
                Registered Email Address
              </label>
              <input
                id="renew-email-input"
                type="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (searchError) setSearchError('');
                }}
                placeholder="name@business.com"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-[#3b28cc] focus:ring-1 focus:ring-[#3b28cc] shadow-2xs"
              />
            </div>

            <div className="sm:col-span-5">
              <label
                htmlFor="renew-zpin-input"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
              >
                Security Z-PIN
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input
                  id="renew-zpin-input"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  pattern="\d{4,6}"
                  maxLength={6}
                  required
                  value={zPin}
                  onChange={(e) => {
                    setZPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (searchError) setSearchError('');
                  }}
                  placeholder="4–6 digits"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-10 pr-10 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-[#3b28cc] focus:ring-1 focus:ring-[#3b28cc] shadow-2xs font-mono tracking-widest"
                />
                <button
                  type="button"
                  onClick={() => setShowPin(!showPin)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPin ? 'Hide Security Z-PIN' : 'Show Security Z-PIN'}
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-[#3b28cc] hover:bg-[#3120b0] text-white px-7 py-3.5 rounded-xl text-sm font-semibold transition-all duration-200 inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs active:scale-[0.99] disabled:opacity-75"
          >
            {loading ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Verifying Account...</span>
              </>
            ) : (
              <>
                <Search className="w-4 h-4" />
                <span>Find Account Licenses</span>
              </>
            )}
          </button>

          {searchError && (
            <div className="mt-3 p-3.5 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{searchError}</span>
            </div>
          )}
        </form>

        {/* Renewal Success Notification */}
        {renewalSuccess && (
          <div className="max-w-xl mx-auto mb-8 p-5 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-900">
            <div className="flex items-start gap-3.5">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="font-normal text-base text-emerald-950 mb-1">
                  License Successfully Renewed!
                </h4>
                <p className="text-xs sm:text-sm text-emerald-800 mb-2">
                  Renewal of ₹{renewalSuccess.amountInr.toLocaleString('en-IN')} confirmed. Your{' '}
                  <b>{renewalSuccess.planName}</b> license validity has been extended to{' '}
                  <b>{formatDateDisplay(renewalSuccess.expiresAt, renewalSuccess.billingDuration)}</b>.
                </p>
                {renewalSuccess.licenseKeyHint && (
                  <p className="text-xs font-mono text-emerald-900 bg-white/80 border border-emerald-300 px-3 py-1.5 rounded-lg w-fit">
                    Reference: {renewalSuccess.licenseKeyHint}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Search Results */}
        {searched && (
          <div className="max-w-2xl mx-auto">
            {licenses.length > 0 ? (
              <div className="space-y-4">
                <h3 className="text-sm font-normal text-slate-900 uppercase tracking-wider">
                  Account Licenses ({licenses.length})
                </h3>

                {licenses.map((lic, index) => {
                  const isRecurring =
                    lic.billingDuration === 'monthly' || lic.billingDuration === 'yearly';
                  const isRevoked = lic.licenseStatus === 'revoked';
                  const isActive =
                    lic.licenseStatus === 'active' || lic.licenseStatus === 'pending_activation';
                  const isProcessing = renewingId === lic.licenseId;
                  const priceLabel = getRenewalPriceLabel(lic);

                  return (
                    <div
                      key={lic.licenseId || index}
                      className="border border-slate-200 bg-slate-50/70 rounded-2xl p-5 sm:p-6 transition-all hover:border-[#3b28cc]/40 hover:bg-white shadow-2xs"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                        <div>
                          <div className="flex flex-wrap items-center gap-2.5 mb-1">
                            <span className="font-mono text-sm sm:text-base font-bold text-slate-950">
                              {lic.licenseKeyHint || 'Account License'}
                            </span>
                            <span
                              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase ${
                                isActive
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-red-100 text-red-800'
                              }`}
                            >
                              {lic.licenseStatus.replace('_', ' ')}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">
                            Account: <span className="font-medium text-slate-700">{lic.email}</span>
                            {lic.businessName ? ` · ${lic.businessName}` : ''}
                          </p>
                        </div>

                        <div className="text-left sm:text-right">
                          <span className="text-xs font-semibold text-[#3b28cc] bg-purple-50 px-2.5 py-1 rounded-md">
                            {lic.planName}
                          </span>
                        </div>
                      </div>

                      <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-2 text-xs text-slate-600">
                          <Calendar className="w-4 h-4 text-slate-400" />
                          <span>
                            Validity:{' '}
                            <b>{formatDateDisplay(lic.expiresAt, lic.billingDuration)}</b>
                          </span>
                        </div>

                        {/* Renewal Action */}
                        {isRevoked ? (
                          <span className="text-xs text-red-700 font-semibold bg-red-50 px-3 py-1.5 rounded-lg">
                            Revoked — Contact Support
                          </span>
                        ) : isRecurring ? (
                          <button
                            onClick={() => handleRenewPayment(lic)}
                            disabled={isProcessing}
                            className="bg-[#3b28cc] hover:bg-[#3120b0] text-white px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs active:scale-95 disabled:opacity-75"
                          >
                            {isProcessing ? (
                              <>
                                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                <span>Processing ({priceLabel})...</span>
                              </>
                            ) : (
                              <>
                                <span>
                                  Renew {lic.billingDuration === 'yearly' ? '1 Year' : '1 Month'} ({priceLabel})
                                </span>
                                <ArrowRight className="w-4 h-4" />
                              </>
                            )}
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 text-xs text-emerald-700 font-semibold bg-emerald-50 px-3 py-1.5 rounded-lg">
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Lifetime Plan — No renewal required</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-10 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
                <AlertCircle className="w-10 h-10 text-slate-400 mx-auto mb-3" />
                <h4 className="text-base font-normal text-slate-900 mb-1">No Licenses Found</h4>
                <p className="text-xs sm:text-sm text-slate-600 max-w-sm mx-auto mb-6">
                  No verified license was found for <b>{email}</b>.
                </p>
                <button
                  onClick={onNavigateToPricing}
                  className="bg-[#3b28cc] hover:bg-[#3120b0] text-white px-6 py-2.5 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <span>Purchase New License</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Account-Based Licensing Info */}
        <div className="mt-10 p-4 bg-purple-50/70 border border-purple-100 rounded-2xl text-xs text-slate-700">
          <h4 className="font-normal text-slate-900 mb-1.5 flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4 text-[#3b28cc]" />
            <span>Account-Based Renewal &amp; Sync</span>
          </h4>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            Your ZenterPrime license belongs to your authenticated customer account rather than a single device. Once renewed, signing in inside ZenterPrime automatically retrieves your extended validity period.
          </p>
        </div>

        {/* Help footer */}
        <div className="mt-8 pt-6 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Encrypted Server-Verified License Renewal</span>
          </div>
          {isReleased ? (
            <a
              href={latestRelease.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#3b28cc] hover:underline font-medium cursor-pointer"
            >
              Download {latestRelease.installerFileName}
            </a>
          ) : (
            <span className="text-slate-500 font-medium">
              Desktop release unlocks 31 Dec 2026, 00:00 IST
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
export default RenewLicense;
