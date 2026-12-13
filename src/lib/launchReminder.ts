const STORAGE_KEY = 'zp_launch_day_reminders_v1';

type ReminderStore = Record<string, boolean>;

function readStore(): ReminderStore {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as ReminderStore)
      : {};
  } catch {
    return {};
  }
}

function writeStore(store: ReminderStore): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export function getLaunchReminderEnabled(purchaseId: string, email?: string): boolean {
  const store = readStore();
  if (purchaseId && typeof store[`id:${purchaseId}`] === 'boolean') {
    return store[`id:${purchaseId}`];
  }
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail && typeof store[`email:${cleanEmail}`] === 'boolean') {
    return store[`email:${cleanEmail}`];
  }
  return false;
}

export function setLaunchReminderEnabled(
  purchaseId: string,
  enabled: boolean,
  email?: string
): void {
  const store = readStore();
  if (purchaseId) {
    store[`id:${purchaseId}`] = enabled;
  }
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail) {
    store[`email:${cleanEmail}`] = enabled;
  }
  writeStore(store);
}
