import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'motion/react';
import { Download, ExternalLink } from 'lucide-react';
import { useMotionProfile } from '../hooks/useMotionProfile';
import { ReleaseStatusState } from '../hooks/useReleaseStatus';
import { type AppReleaseInfo, DEFAULT_APP_RELEASE } from '../config/releaseConfig';
import { TRIAL_WEB_URL } from './Modals';
import { LaunchCelebrationOverlay } from './LaunchCelebrationOverlay';

interface HeroProps {
  release: ReleaseStatusState;
  latestRelease?: AppReleaseInfo;
  onGetStarted?: () => void;
  onPreBookLicense?: () => void;
}

const EASE_CINEMATIC: [number, number, number, number] = [0.16, 1, 0.3, 1];

const HERO_LEAD_WORDS = ['Faster', 'accounting', 'for'];
const HERO_ACCENT_WORDS = [
  { text: 'Retail', gradientClass: 'from-[#3730A3] to-[#4F46E5]' },
  { text: 'Shopkeepers', gradientClass: 'from-[#4F46E5] to-[#7C83FF]' },
];

const padUnit = (value: number): string => String(value).padStart(2, '0');

interface HeroCountdownUnitProps {
  label: string;
  value: string;
}

const HeroCountdownUnit = React.memo<HeroCountdownUnitProps>(({ label, value }) => (
  <div className="flex flex-col items-center">
    <span className="tabular-nums text-[clamp(1.85rem,5vw,2.85rem)] font-medium text-slate-950 leading-none select-none">
      {value}
    </span>
    <span className="text-[11px] sm:text-[13px] text-slate-500 mt-2 font-normal">
      {label}
    </span>
  </div>
));

HeroCountdownUnit.displayName = 'HeroCountdownUnit';

export const Hero: React.FC<HeroProps> = ({
  release,
  latestRelease = DEFAULT_APP_RELEASE,
  onGetStarted,
  onPreBookLicense,
}) => {
  const heroRef = useRef<HTMLElement | null>(null);
  const { prefersReducedMotion, allowParallax } = useMotionProfile();

  const [celebrationActive, setCelebrationActive] = useState(false);
  const [isCountdownFading, setIsCountdownFading] = useState(false);
  const [showPostLaunchHero, setShowPostLaunchHero] = useState(
    () => release.isReleased && !release.justReleased
  );
  const hasStartedCelebrationRef = useRef(false);
  const handoffFromCelebrationRef = useRef(false);

  useEffect(() => {
    if (!release.isReleased) {
      hasStartedCelebrationRef.current = false;
      handoffFromCelebrationRef.current = false;
      setCelebrationActive(false);
      setIsCountdownFading(false);
      setShowPostLaunchHero(false);
      return;
    }

    if (release.justReleased && !hasStartedCelebrationRef.current) {
      hasStartedCelebrationRef.current = true;
      handoffFromCelebrationRef.current = true;
      setIsCountdownFading(true);
      setCelebrationActive(true);
    } else if (!release.justReleased && !hasStartedCelebrationRef.current) {
      setShowPostLaunchHero(true);
    }
  }, [release.isReleased, release.justReleased]);

  const handleDarkCurtainOpaque = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    setShowPostLaunchHero(true);
  }, []);

  const handleCelebrationComplete = useCallback(() => {
    setCelebrationActive(false);
    setIsCountdownFading(false);
  }, []);

  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });

  const screenshotY = useTransform(scrollYProgress, [0, 1], allowParallax ? [0, -28] : [0, 0]);
  const screenshotScale = useTransform(scrollYProgress, [0, 1], allowParallax ? [1, 0.985] : [1, 1]);

  const displayDays = !release.isSynced ? '--' : padUnit(release.days);
  const displayHours = !release.isSynced ? '--' : padUnit(release.hours);
  const displayMinutes = !release.isSynced ? '--' : padUnit(release.minutes);
  const displaySeconds = !release.isSynced ? '--' : padUnit(release.seconds);

  const units = [
    { label: 'Days', value: displayDays },
    { label: 'Hours', value: displayHours },
    { label: 'Minutes', value: displayMinutes },
    { label: 'Seconds', value: displaySeconds },
  ];

  const shouldAnimateDirectReveal =
    !prefersReducedMotion && !handoffFromCelebrationRef.current;

  return (
    <>
      {showPostLaunchHero ? (
        <section
          ref={heroRef}
          id="hero-section"
          className="relative min-h-[calc(100vh-72px)] flex items-center justify-center bg-gradient-to-b from-white via-[#F8F7FF] to-[#F3F2FF] border-b border-[#E5E7EB] overflow-hidden"
        >
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'radial-gradient(ellipse 72% 55% at 50% 42%, rgba(79, 70, 229, 0.065) 0%, rgba(248, 247, 255, 0) 72%)',
            }}
          />

          <div
            id="launch-countdown"
            className="relative z-10 w-full max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12 text-center flex flex-col items-center"
          >
            <motion.div
              initial={shouldAnimateDirectReveal ? { opacity: 0, y: 12 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE_CINEMATIC }}
              className="w-full flex flex-col items-center"
            >
              <p className="text-xs sm:text-sm font-medium tracking-[0.22em] uppercase text-[#4338ca] mb-4">
                Finally
              </p>
              <h1 className="launch-live-headline text-[clamp(2.85rem,7.5vw,5.5rem)] tracking-tight text-slate-950 leading-[1.02] mb-4">
                WE&apos;RE LIVE
              </h1>
              <p className="text-lg sm:text-2xl font-medium text-slate-900 mb-3">
                Meet ZenterPrime {latestRelease.displayVersion}
              </p>
              <p className="text-sm sm:text-base text-slate-600 max-w-xl mx-auto leading-relaxed mb-9">
                Accounting, inventory and business management — built to make everyday business operations simpler.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 sm:gap-4 w-full">
                <button
                  id="btn-launch-live-download"
                  type="button"
                  onClick={onGetStarted}
                  className="primary-btn w-full sm:w-auto px-7 py-3 rounded-[6px] text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Download ZenterPrime</span>
                </button>
                <a
                  id="btn-launch-live-trial"
                  href={TRIAL_WEB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="secondary-btn w-full sm:w-auto px-7 py-3 rounded-[6px] text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <span>Explore Trial Access</span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                </a>
              </div>
            </motion.div>
          </div>
        </section>
      ) : (
        <section
          ref={heroRef}
          id="hero-section"
          className="relative pt-14 sm:pt-20 pb-16 sm:pb-24 bg-white border-b border-[#E5E7EB] overflow-hidden"
        >
          <div className="max-w-[1240px] mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
            {/* Centered Header & Subtitle */}
            <div className="text-center max-w-3xl mx-auto mb-9 sm:mb-11">
              <h1 className="text-[clamp(2.1rem,4.5vw,3.5rem)] text-slate-800 tracking-tight leading-[1.15] mb-5">
                <span className="block">
                  {HERO_LEAD_WORDS.map((word, idx) => (
                    <span
                      key={word}
                      className={`inline-block overflow-hidden align-bottom ${
                        idx < HERO_LEAD_WORDS.length - 1 ? 'mr-[0.25em]' : ''
                      }`}
                    >
                      <motion.span
                        className="inline-block"
                        initial={prefersReducedMotion ? false : { y: '100%', opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{
                          duration: 0.6,
                          delay: 0.08 + idx * 0.06,
                          ease: EASE_CINEMATIC,
                        }}
                      >
                        {word}
                      </motion.span>
                    </span>
                  ))}
                </span>

                <span className="block mt-0.5">
                  {HERO_ACCENT_WORDS.map((word, idx) => (
                    <span
                      key={word.text}
                      className={`inline-block overflow-hidden align-bottom ${
                        idx === 0 ? 'mr-[0.25em]' : ''
                      }`}
                    >
                      <motion.span
                        className={`inline-block bg-gradient-to-r ${word.gradientClass} bg-clip-text text-transparent`}
                        initial={prefersReducedMotion ? false : { y: '100%', opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{
                          duration: 0.64,
                          delay: 0.26 + idx * 0.07,
                          ease: EASE_CINEMATIC,
                        }}
                      >
                        {word.text}
                      </motion.span>
                    </span>
                  ))}
                </span>
              </h1>

              <motion.p
                initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6, delay: 0.36, ease: EASE_CINEMATIC }}
                className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl mx-auto"
              >
                Lightning-fast party ledgers, automated GSTR-1 returns, instant inventory tracking, and secure offline storage built for modern businesses.
              </motion.p>
            </div>

            {/* Light-Theme Compact Countdown Card inside Hero */}
            <motion.div
              id="launch-countdown"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 18, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.65, delay: 0.42, ease: EASE_CINEMATIC }}
              className="w-full max-w-[740px] mx-auto rounded-[16px] bg-gradient-to-b from-[#F8F7FF] to-[#F3F2FF] border border-[#C7C5FC] px-5 sm:px-12 py-8 sm:py-10 shadow-[0_4px_24px_rgba(79,70,229,0.04)] mb-16 sm:mb-24"
            >
              <div className="grid grid-cols-1 items-center justify-items-center">
                <motion.div
                  animate={
                    isCountdownFading
                      ? { opacity: 0, y: -6 }
                      : { opacity: 1, y: 0 }
                  }
                  transition={{ duration: 0.24, ease: 'easeOut' }}
                  className="col-start-1 row-start-1 w-full text-center flex flex-col items-center"
                >
                  <p className="text-sm sm:text-[15px] text-slate-700 font-normal mb-1.5">
                    Launching
                  </p>
                  <p className="text-lg sm:text-[22px] font-medium bg-gradient-to-r from-[#3730A3] via-[#4F46E5] to-[#7C83FF] bg-clip-text text-transparent tracking-tight mb-7 sm:mb-8">
                    31 December, 2026
                  </p>

                  {/* 4-Column Countdown Grid */}
                  <div
                    className="grid grid-cols-4 gap-2 sm:gap-10 w-full max-w-[460px] mx-auto mb-8"
                    role="timer"
                    aria-live="off"
                  >
                    {units.map((unit) => (
                      <HeroCountdownUnit
                        key={unit.label}
                        label={unit.label}
                        value={unit.value}
                      />
                    ))}
                  </div>

                  {/* Primary & Secondary CTAs matching site-wide button hover effects */}
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4 w-full">
                    <button
                      id="btn-hero-prebook"
                      type="button"
                      onClick={onPreBookLicense}
                      className="primary-btn w-full sm:w-auto h-[39px] px-5 rounded-[6px] text-white text-xs sm:text-[13px] font-medium inline-flex items-center justify-center cursor-pointer whitespace-nowrap"
                    >
                      See Pricing Plans
                    </button>
                    <a
                      id="btn-hero-free-trial"
                      href={TRIAL_WEB_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="secondary-btn w-full sm:w-auto h-[39px] px-5 rounded-[6px] text-xs sm:text-[13px] font-medium inline-flex items-center justify-center cursor-pointer whitespace-nowrap text-center"
                    >
                      Start 14 days free trial
                    </a>
                  </div>
                </motion.div>
              </div>
            </motion.div>

            {/* Full-Width Landscape Screenshot Container with layered entrance & restrained parallax */}
            <motion.div
              style={{ y: screenshotY, scale: screenshotScale }}
              className="w-full max-w-[1240px] mx-auto"
            >
              <motion.div
                initial={prefersReducedMotion ? false : { opacity: 0, y: 28, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.8, delay: 0.36, ease: EASE_CINEMATIC }}
                id="screenshot-5-container"
                className="w-full rounded-xl overflow-hidden bg-white"
                style={{
                  borderWidth: '0.5px',
                  borderStyle: 'solid',
                  borderColor: '#d9d9d9',
                }}
              >
                <img
                  src="/Screenshot (594).png"
                  alt="ZenterPrime Desktop Executive Summary"
                  className="w-full h-auto object-cover block"
                  onError={(e) => {
                    const target = e.currentTarget;
                    target.style.display = 'none';
                    if (target.parentElement) {
                      target.parentElement.innerHTML = `
                        <div class="p-12 text-center bg-gray-50 text-gray-500">
                          <p class="font-semibold text-gray-700 mb-1">ZenterPrime Desktop Executive Summary</p>
                          <p class="text-xs text-gray-400">Please place <code class="bg-gray-200 px-1 py-0.5 rounded">Screenshot (594).png</code> inside your public assets folder.</p>
                        </div>
                      `;
                    }
                  }}
                />
              </motion.div>
            </motion.div>
          </div>
        </section>
      )}

      <LaunchCelebrationOverlay
        isActive={celebrationActive}
        prefersReducedMotion={prefersReducedMotion}
        displayVersion={latestRelease.displayVersion}
        onDarkCurtainOpaque={handleDarkCurtainOpaque}
        onCelebrationComplete={handleCelebrationComplete}
        onGetStarted={onGetStarted}
      />
    </>
  );
};

export default Hero;
