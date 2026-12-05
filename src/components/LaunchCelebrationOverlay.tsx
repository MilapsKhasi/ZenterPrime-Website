import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { Download, ExternalLink } from 'lucide-react';
import { DEFAULT_APP_RELEASE } from '../config/releaseConfig';
import { TRIAL_WEB_URL } from './Modals';

export type CelebrationPhase =
  | 'entering-dark'
  | 'dark-hold'
  | 'speed-zoom'
  | 'reveal'
  | 'handoff';

interface LaunchCelebrationOverlayProps {
  isActive: boolean;
  prefersReducedMotion: boolean;
  displayVersion?: string;
  onDarkCurtainOpaque: () => void;
  onCelebrationComplete: () => void;
  onGetStarted?: () => void;
}

const EASE_CINEMATIC: [number, number, number, number] = [0.16, 1, 0.3, 1];
const EASE_ACCEL_DECEL: [number, number, number, number] = [0.65, 0, 0.25, 1];

export const LaunchCelebrationOverlay: React.FC<LaunchCelebrationOverlayProps> = ({
  isActive,
  prefersReducedMotion,
  displayVersion = DEFAULT_APP_RELEASE.displayVersion,
  onDarkCurtainOpaque,
  onCelebrationComplete,
  onGetStarted,
}) => {
  const [phase, setPhase] = useState<CelebrationPhase>('entering-dark');

  useEffect(() => {
    if (!isActive) return;

    setPhase('entering-dark');

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const timers: number[] = [];

    if (prefersReducedMotion) {
      timers.push(
        window.setTimeout(() => {
          onDarkCurtainOpaque();
          setPhase('reveal');
        }, 420),
        window.setTimeout(() => {
          setPhase('handoff');
        }, 1200),
        window.setTimeout(() => {
          document.body.style.overflow = prevOverflow;
          onCelebrationComplete();
        }, 1550)
      );
    } else {
      // 0ms -> 260ms: Countdown elements fade out cleanly inside Hero
      // 260ms -> 480ms: Full-viewport obsidian curtain settles to opacity 1
      // 480ms -> 1480ms: Exact 1-second dark hold
      // 1480ms -> 3180ms: Cinematic speed-zoom + progressive dark-to-light transformation
      // 3180ms -> 4220ms: Full-screen "Finally — WE'RE LIVE" reveal on settled light canvas
      // 4220ms -> 4570ms: Pixel-aligned crossfade handoff to interactive post-launch Hero
      timers.push(
        window.setTimeout(() => {
          onDarkCurtainOpaque();
          setPhase('dark-hold');
        }, 480),
        window.setTimeout(() => {
          setPhase('speed-zoom');
        }, 1480),
        window.setTimeout(() => {
          setPhase('reveal');
        }, 3180),
        window.setTimeout(() => {
          setPhase('handoff');
        }, 4220),
        window.setTimeout(() => {
          document.body.style.overflow = prevOverflow;
          onCelebrationComplete();
        }, 4570)
      );
    }

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      document.body.style.overflow = prevOverflow;
    };
  }, [isActive, prefersReducedMotion, onDarkCurtainOpaque, onCelebrationComplete]);

  if (!isActive || typeof document === 'undefined') {
    return null;
  }

  const isSpeedZoomOrLater =
    phase === 'speed-zoom' || phase === 'reveal' || phase === 'handoff';
  const isRevealOrLater = phase === 'reveal' || phase === 'handoff';

  const handleDownloadClick = () => {
    onCelebrationComplete();
    onGetStarted?.();
  };

  return createPortal(
    <motion.div
      id="launch-celebration-portal"
      aria-live="polite"
      className="fixed inset-0 z-[120] pointer-events-auto overflow-hidden select-none"
      initial={{ opacity: 1 }}
      animate={{ opacity: phase === 'handoff' ? 0 : 1 }}
      transition={{ duration: 0.35, ease: 'easeOut' }}
    >
      {/* Layer 1: Full-Viewport Obsidian Dark Stage (fades in after countdown disappears) */}
      <motion.div
        className="absolute inset-0 bg-[#05070e]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.22, delay: 0.18, ease: 'easeOut' }
            : { duration: 0.22, delay: 0.26, ease: [0.4, 0, 0.2, 1] }
        }
      >
        {/* Subtle dark ambient film grain during dark hold & early zoom */}
        <div className="absolute inset-0 countdown-grain pointer-events-none" />
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, rgba(67, 56, 202, 0.08) 0%, rgba(5, 7, 14, 0) 62%)',
          }}
        />
      </motion.div>

      {/* Layer 2: Cinematic Speed-Zoom Environment (full-viewport forward motion, no card zoom) */}
      {!prefersReducedMotion && isSpeedZoomOrLater && (
        <div
          className="absolute inset-0 pointer-events-none overflow-hidden flex items-center justify-center"
          aria-hidden="true"
        >
          {/* Radial velocity streaks radiating from screen center */}
          <motion.div
            className="absolute w-[180vmax] h-[180vmax]"
            style={{
              background:
                'repeating-conic-gradient(from 0deg, rgba(165, 180, 252, 0.14) 0deg 1.2deg, transparent 1.2deg 9deg)',
              maskImage:
                'radial-gradient(circle, transparent 6%, rgba(0,0,0,0.85) 28%, transparent 72%)',
              WebkitMaskImage:
                'radial-gradient(circle, transparent 6%, rgba(0,0,0,0.85) 28%, transparent 72%)',
              willChange: 'transform, opacity',
            }}
            initial={{ scale: 0.28, opacity: 0 }}
            animate={{ scale: 2.5, opacity: [0, 0.75, 0.45, 0] }}
            transition={{ duration: 1.55, ease: EASE_ACCEL_DECEL }}
          />

          {/* Concentric forward-motion depth rings (clear acceleration then smooth deceleration) */}
          {[
            { delay: 0, maxScale: 4.2, borderColor: 'rgba(129, 140, 248, 0.45)' },
            { delay: 0.13, maxScale: 4.5, borderColor: 'rgba(165, 180, 252, 0.4)' },
            { delay: 0.26, maxScale: 4.8, borderColor: 'rgba(224, 231, 255, 0.55)' },
          ].map((ring, idx) => (
            <motion.div
              key={idx}
              className="absolute w-[60vmin] h-[60vmin] rounded-full"
              style={{
                border: `1.5px solid ${ring.borderColor}`,
                boxShadow: `0 0 42px ${ring.borderColor}`,
                willChange: 'transform, opacity',
              }}
              initial={{ scale: 0.12, opacity: 0 }}
              animate={{
                scale: ring.maxScale,
                opacity: [0, 0.85, 0.55, 0],
              }}
              transition={{
                duration: 1.4,
                delay: ring.delay,
                ease: EASE_ACCEL_DECEL,
              }}
            />
          ))}

          {/* Progressive Dark-to-Light Horizon Core (Indigo -> Luminous Periwinkle) */}
          <motion.div
            className="absolute w-[90vmax] h-[90vmax] rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(99, 102, 241, 0.92) 0%, rgba(67, 56, 202, 0.55) 36%, rgba(5, 7, 14, 0) 72%)',
              willChange: 'transform, opacity',
            }}
            initial={{ scale: 0.14, opacity: 0 }}
            animate={{ scale: 3.4, opacity: [0, 0.95, 0.4, 0] }}
            transition={{ duration: 1.45, ease: EASE_ACCEL_DECEL }}
          />

          <motion.div
            className="absolute w-[95vmax] h-[95vmax] rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(255, 255, 255, 0.98) 0%, rgba(238, 242, 255, 0.9) 34%, rgba(199, 210, 254, 0.45) 58%, rgba(255, 255, 255, 0) 76%)',
              willChange: 'transform, opacity',
            }}
            initial={{ scale: 0.08, opacity: 0 }}
            animate={{ scale: 3.8, opacity: [0, 0.85, 1] }}
            transition={{ duration: 1.32, delay: 0.34, ease: [0.45, 0, 0.2, 1] }}
          />
        </div>
      )}

      {/* Layer 3: Settled Full-Viewport Light Launch Environment */}
      <motion.div
        className="absolute inset-0 bg-gradient-to-b from-white via-[#F8F7FF] to-[#F3F2FF]"
        initial={{ opacity: 0 }}
        animate={{ opacity: isSpeedZoomOrLater ? 1 : 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.35, ease: 'easeOut' }
            : { duration: 0.78, delay: 0.82, ease: [0.22, 1, 0.36, 1] }
        }
      >
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 72% 55% at 50% 42%, rgba(79, 70, 229, 0.065) 0%, rgba(248, 247, 255, 0) 72%)',
          }}
        />
      </motion.div>

      {/* Layer 4: Full-Screen "Finally — WE'RE LIVE" Reveal (pt-[72px] aligns pixel-for-pixel with post-launch Hero) */}
      <div className="relative z-10 min-h-screen pt-[72px] flex items-center justify-center px-4 sm:px-6 lg:px-8">
        {isRevealOrLater && (
          <div className="w-full max-w-3xl mx-auto text-center flex flex-col items-center py-12">
            <motion.p
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, delay: 0.06, ease: EASE_CINEMATIC }}
              className="text-xs sm:text-sm font-medium tracking-[0.22em] uppercase text-[#4338ca] mb-4"
            >
              Finally
            </motion.p>

            <motion.h2
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 20, scale: 0.96 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.58, delay: 0.16, ease: EASE_CINEMATIC }}
              className="launch-live-headline text-[clamp(2.85rem,7.5vw,5.5rem)] tracking-tight text-slate-950 leading-[1.02] mb-4"
            >
              WE&apos;RE LIVE
            </motion.h2>

            <motion.p
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.28, ease: EASE_CINEMATIC }}
              className="text-lg sm:text-2xl font-medium text-slate-900 mb-3"
            >
              Meet ZenterPrime {displayVersion}
            </motion.p>

            <motion.p
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.36, ease: EASE_CINEMATIC }}
              className="text-sm sm:text-base text-slate-600 max-w-xl mx-auto leading-relaxed mb-9"
            >
              Accounting, inventory and business management — built to make everyday business operations simpler.
            </motion.p>

            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.46, ease: EASE_CINEMATIC }}
              className="flex flex-col sm:flex-row items-center justify-center gap-3.5 sm:gap-4 w-full"
            >
              <button
                type="button"
                onClick={handleDownloadClick}
                className="primary-btn w-full sm:w-auto px-7 py-3 rounded-[6px] text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>Download ZenterPrime</span>
              </button>
              <a
                href={TRIAL_WEB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="secondary-btn w-full sm:w-auto px-7 py-3 rounded-[6px] text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <span>Explore Trial Access</span>
                <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              </a>
            </motion.div>
          </div>
        )}
      </div>
    </motion.div>,
    document.body
  );
};

export default LaunchCelebrationOverlay;
