import { supabase } from './supabase';
import {
  type AppReleaseInfo,
  compareSemverDesc,
  DEFAULT_APP_RELEASE,
  formatDisplayVersion,
  formatFileSizeBytes,
  RELEASE_CONFIG,
  setActiveLatestRelease,
  stripLeadingV,
} from '../config/releaseConfig';

export interface SupabaseAppReleaseRow {
  version: string | null;
  tag: string | null;
  release_name: string | null;
  release_notes: string | null;
  setup_download_url: string | null;
  portable_download_url: string | null;
  setup_file_name: string | null;
  setup_size_bytes: number | null;
  release_page_url: string | null;
  published_at: string | null;
}

function extractFileNameFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const segment = parsed.pathname.split('/').filter(Boolean).pop();
    return segment ? decodeURIComponent(segment) : null;
  } catch {
    const clean = rawUrl.split('?')[0].split('#')[0];
    const segment = clean.split('/').filter(Boolean).pop();
    return segment || null;
  }
}

function formatPublishedDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function mapReleaseRowToInfo(row: SupabaseAppReleaseRow): AppReleaseInfo {
  const rawVersion = row.version?.trim() || row.tag?.trim() || RELEASE_CONFIG.version;
  const cleanVersion = stripLeadingV(rawVersion) || RELEASE_CONFIG.version;
  const displayVersion = formatDisplayVersion(cleanVersion);
  const tag = row.tag?.trim() || `v${cleanVersion}`;

  const setupDownloadUrl = row.setup_download_url?.trim() || null;
  const portableDownloadUrl = row.portable_download_url?.trim() || null;
  const downloadUrl = setupDownloadUrl || portableDownloadUrl || DEFAULT_APP_RELEASE.downloadUrl;

  const installerFileName =
    row.setup_file_name?.trim() ||
    extractFileNameFromUrl(downloadUrl) ||
    `ZenterPrime.Setup.${cleanVersion}.exe`;

  const setupSizeBytes =
    typeof row.setup_size_bytes === 'number' && Number.isFinite(row.setup_size_bytes)
      ? row.setup_size_bytes
      : null;

  return {
    version: cleanVersion,
    displayVersion,
    tag,
    releaseName:
      row.release_name?.trim() || `${RELEASE_CONFIG.productName} ${displayVersion} Desktop`,
    releaseNotes: row.release_notes?.trim() || null,
    downloadUrl,
    setupDownloadUrl,
    portableDownloadUrl,
    installerFileName,
    setupSizeBytes,
    fileSizeLabel: formatFileSizeBytes(setupSizeBytes, DEFAULT_APP_RELEASE.fileSizeLabel),
    releasePageUrl: row.release_page_url?.trim() || DEFAULT_APP_RELEASE.releasePageUrl,
    publishedAt: row.published_at || null,
    publishedDateLabel: formatPublishedDate(row.published_at),
    sha256: RELEASE_CONFIG.sha256,
    isFromRemote: true,
  };
}

export function pickHighestSemverRelease(rows: SupabaseAppReleaseRow[]): AppReleaseInfo | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;

  let bestRow: SupabaseAppReleaseRow | null = null;
  let bestVersion = '';
  let bestPublishedMs = Number.NEGATIVE_INFINITY;

  for (const row of rows) {
    const candidateVersion = stripLeadingV(row.version?.trim() || row.tag?.trim() || '');
    if (!candidateVersion) continue;

    const candidatePublishedMs = row.published_at ? Date.parse(row.published_at) : 0;
    const normalizedPublishedMs = Number.isFinite(candidatePublishedMs) ? candidatePublishedMs : 0;

    if (!bestRow) {
      bestRow = row;
      bestVersion = candidateVersion;
      bestPublishedMs = normalizedPublishedMs;
      continue;
    }

    const semverDiff = compareSemverDesc(candidateVersion, bestVersion);
    if (semverDiff < 0) {
      bestRow = row;
      bestVersion = candidateVersion;
      bestPublishedMs = normalizedPublishedMs;
    } else if (semverDiff === 0 && normalizedPublishedMs > bestPublishedMs) {
      bestRow = row;
      bestVersion = candidateVersion;
      bestPublishedMs = normalizedPublishedMs;
    }
  }

  return bestRow ? mapReleaseRowToInfo(bestRow) : null;
}

export async function fetchLatestActiveRelease(): Promise<{
  success: boolean;
  release: AppReleaseInfo;
  error?: string;
}> {
  try {
    const { data, error } = await supabase
      .from('app_releases')
      .select(
        'version, tag, release_name, release_notes, setup_download_url, portable_download_url, setup_file_name, setup_size_bytes, release_page_url, published_at'
      )
      .eq('is_active', true)
      .order('published_at', { ascending: false })
      .limit(15);

    if (error) {
      return {
        success: false,
        release: DEFAULT_APP_RELEASE,
        error: error.message,
      };
    }

    const best = pickHighestSemverRelease((data || []) as SupabaseAppReleaseRow[]);
    if (!best) {
      return {
        success: false,
        release: DEFAULT_APP_RELEASE,
        error: 'No active releases found',
      };
    }

    setActiveLatestRelease(best);
    return {
      success: true,
      release: best,
    };
  } catch (err: unknown) {
    return {
      success: false,
      release: DEFAULT_APP_RELEASE,
      error: err instanceof Error ? err.message : 'Unable to fetch latest release',
    };
  }
}
