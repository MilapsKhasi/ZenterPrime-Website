export interface ReleaseSnapshot {
  isSynced: boolean;
  isReleased: boolean;
  targetTimestampMs: number;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  istCurrentFormatted: string;
  istLaunchFormatted: string;
}

export interface AppReleaseInfo {
  version: string;
  displayVersion: string;
  tag: string;
  releaseName: string;
  releaseNotes: string | null;
  downloadUrl: string;
  setupDownloadUrl: string | null;
  portableDownloadUrl: string | null;
  installerFileName: string;
  setupSizeBytes: number | null;
  fileSizeLabel: string;
  releasePageUrl: string;
  publishedAt: string | null;
  publishedDateLabel: string | null;
  sha256: string;
  isFromRemote: boolean;
}

/**
 * Centralized release and download configuration.
 * Provides static fallback values while loading or if offline/unreachable.
 */
const DEFAULT_RELEASE_DOWNLOAD_URL =
  'https://github.com/MilapsKhasi/ZenterPrime-7.4/releases/download/release-7.4/ZenterPrime.Setup.7.4.0.exe';

const DEFAULT_RELEASE_PAGE_URL =
  'https://github.com/MilapsKhasi/ZenterPrime-7.4/releases/tag/release-7.4';

export const RELEASE_CONFIG = {
  productName: 'ZenterPrime',
  version: '7.4.0',
  editionLabel: '7.4 Desktop',
  launchDateIso: '2026-12-31T00:00:00+05:30',
  timezone: 'Asia/Kolkata',
  timezoneLabel: 'IST (Asia/Kolkata)',
  downloadUrl:
    ((typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_RELEASE_DOWNLOAD_URL
      : undefined
    )?.trim()) || DEFAULT_RELEASE_DOWNLOAD_URL,
  installerFileName: 'ZenterPrime.Setup.7.4.0.exe',
  fileSizeLabel: '46.1 MB',
  releasePageUrl: DEFAULT_RELEASE_PAGE_URL,
  sha256: 'e8b15fa316d2b49c0d381fc285c5b967a14e9f7823e592070dc823298c414fa9',
} as const;

export function stripLeadingV(rawVersion: string): string {
  return rawVersion.trim().replace(/^[vV]+/, '');
}

export function parseSemverTuple(rawVersion: string): [number, number, number] {
  const clean = stripLeadingV(rawVersion).split(/[-+]/)[0] || '';
  const parts = clean.split('.').map((segment) => {
    const parsed = Number.parseInt(segment.replace(/\D.*$/, ''), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function compareSemverDesc(aVersion: string, bVersion: string): number {
  const a = parseSemverTuple(aVersion);
  const b = parseSemverTuple(bVersion);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) {
      return b[i] - a[i];
    }
  }
  return 0;
}

export function formatDisplayVersion(rawVersion: string): string {
  const clean = stripLeadingV(rawVersion);
  if (!clean) return '7.4';
  const [major, minor, patch] = parseSemverTuple(clean);
  if (major === 0 && minor === 0 && patch === 0) {
    return clean;
  }
  return patch === 0 ? `${major}.${minor}` : `${major}.${minor}.${patch}`;
}

export function formatFileSizeBytes(
  bytes: number | null | undefined,
  fallbackLabel: string = RELEASE_CONFIG.fileSizeLabel
): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return fallbackLabel;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = bytes / 1024;
  return `${Math.max(1, Math.round(kb))} KB`;
}

export const DEFAULT_APP_RELEASE: AppReleaseInfo = {
  version: RELEASE_CONFIG.version,
  displayVersion: formatDisplayVersion(RELEASE_CONFIG.version),
  tag: `v${RELEASE_CONFIG.version}`,
  releaseName: `${RELEASE_CONFIG.productName} ${formatDisplayVersion(RELEASE_CONFIG.version)} Desktop`,
  releaseNotes: null,
  downloadUrl: RELEASE_CONFIG.downloadUrl,
  setupDownloadUrl: RELEASE_CONFIG.downloadUrl,
  portableDownloadUrl: null,
  installerFileName: RELEASE_CONFIG.installerFileName,
  setupSizeBytes: null,
  fileSizeLabel: RELEASE_CONFIG.fileSizeLabel,
  releasePageUrl: RELEASE_CONFIG.releasePageUrl,
  publishedAt: null,
  publishedDateLabel: null,
  sha256: RELEASE_CONFIG.sha256,
  isFromRemote: false,
};

let activeLatestRelease: AppReleaseInfo = DEFAULT_APP_RELEASE;

export function setActiveLatestRelease(release: AppReleaseInfo): void {
  activeLatestRelease = release;
}

export function getLatestReleaseSnapshot(): AppReleaseInfo {
  return activeLatestRelease;
}

export const LAUNCH_TIMESTAMP_MS = Date.parse(RELEASE_CONFIG.launchDateIso);

const istDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: RELEASE_CONFIG.timezone,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const istLaunchDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: RELEASE_CONFIG.timezone,
  day: '2-digit',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/**
 * Monotonic anchor calibrated against authoritative Supabase PostgreSQL server time.
 * Uses performance.now() elapsed deltas between server syncs so local clock edits cannot skew time.
 */
let serverTimeAnchor: { serverMs: number; perfMs: number } | null = null;

export function setAuthoritativeServerTime(serverMs: number): void {
  if (!Number.isFinite(serverMs)) return;
  serverTimeAnchor = {
    serverMs,
    perfMs: performance.now(),
  };
}

export function getAuthoritativeNowMs(): number | null {
  if (!serverTimeAnchor) return null;
  const elapsedMs = Math.max(0, performance.now() - serverTimeAnchor.perfMs);
  return serverTimeAnchor.serverMs + elapsedMs;
}

export function isProductReleased(nowMs?: number): boolean {
  const authoritativeNow = nowMs ?? getAuthoritativeNowMs();
  if (authoritativeNow === null) return false;
  return authoritativeNow >= LAUNCH_TIMESTAMP_MS;
}

export function getReleaseSnapshot(nowMs?: number): ReleaseSnapshot {
  const authoritativeNow = nowMs ?? getAuthoritativeNowMs();

  if (authoritativeNow === null) {
    return {
      isSynced: false,
      isReleased: false,
      targetTimestampMs: LAUNCH_TIMESTAMP_MS,
      remainingMs: LAUNCH_TIMESTAMP_MS,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      istCurrentFormatted: 'Syncing server time...',
      istLaunchFormatted: `${istLaunchDateFormatter.format(new Date(LAUNCH_TIMESTAMP_MS))} IST`,
    };
  }

  const diffMs = Math.max(0, LAUNCH_TIMESTAMP_MS - authoritativeNow);
  const released = diffMs === 0;

  const totalSeconds = released ? 0 : Math.ceil(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    isSynced: true,
    isReleased: released,
    targetTimestampMs: LAUNCH_TIMESTAMP_MS,
    remainingMs: diffMs,
    days,
    hours,
    minutes,
    seconds,
    istCurrentFormatted: `${istDateTimeFormatter.format(new Date(authoritativeNow))} IST`,
    istLaunchFormatted: `${istLaunchDateFormatter.format(new Date(LAUNCH_TIMESTAMP_MS))} IST`,
  };
}

export function triggerReleaseDownload(releaseOverride?: AppReleaseInfo): void {
  if (!isProductReleased()) return;

  const release = releaseOverride ?? activeLatestRelease;
  const targetUrl =
    release.downloadUrl ||
    release.setupDownloadUrl ||
    release.portableDownloadUrl ||
    RELEASE_CONFIG.downloadUrl;
  const targetFileName = release.installerFileName || RELEASE_CONFIG.installerFileName;

  try {
    const link = document.createElement('a');
    link.href = targetUrl;
    link.setAttribute('download', targetFileName);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  }
}
