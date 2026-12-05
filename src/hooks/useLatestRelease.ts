import { useEffect, useState } from 'react';
import {
  type AppReleaseInfo,
  getLatestReleaseSnapshot,
} from '../config/releaseConfig';
import { fetchLatestActiveRelease } from '../lib/releaseClient';

const RELEASE_REFRESH_INTERVAL_MS = 5 * 60_000;

export function useLatestRelease(): AppReleaseInfo {
  const [latestRelease, setLatestRelease] = useState<AppReleaseInfo>(() =>
    getLatestReleaseSnapshot()
  );

  useEffect(() => {
    let isMounted = true;
    let isFetching = false;

    const loadLatest = async () => {
      if (!isMounted || isFetching) return;
      isFetching = true;

      const result = await fetchLatestActiveRelease();
      isFetching = false;

      if (!isMounted || !result.success) return;

      setLatestRelease((prev) => {
        if (
          prev.isFromRemote === result.release.isFromRemote &&
          prev.version === result.release.version &&
          prev.downloadUrl === result.release.downloadUrl &&
          prev.installerFileName === result.release.installerFileName &&
          prev.setupSizeBytes === result.release.setupSizeBytes &&
          prev.releasePageUrl === result.release.releasePageUrl &&
          prev.publishedAt === result.release.publishedAt
        ) {
          return prev;
        }
        return result.release;
      });
    };

    void loadLatest();

    const intervalId = window.setInterval(() => {
      void loadLatest();
    }, RELEASE_REFRESH_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadLatest();
      }
    };

    const handleOnlineOrFocus = () => {
      void loadLatest();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleOnlineOrFocus);
    window.addEventListener('online', handleOnlineOrFocus);

    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleOnlineOrFocus);
      window.removeEventListener('online', handleOnlineOrFocus);
    };
  }, []);

  return latestRelease;
}
