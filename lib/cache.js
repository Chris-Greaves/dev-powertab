const CACHE_KEY = "prCache";
const LOCK_KEY = "prRefreshLock";
const LOCK_MS = 30_000;

/** @returns {Promise<{data: any, fetchedAt: number} | null>} */
export async function readCache() {
  const { [CACHE_KEY]: entry } = await browser.storage.local.get(CACHE_KEY);
  return entry || null;
}

export async function writeCache(data) {
  await browser.storage.local.set({ [CACHE_KEY]: { data, fetchedAt: Date.now() } });
}

export async function clearCache() {
  await browser.storage.local.remove([CACHE_KEY, LOCK_KEY]);
}

export function isStale(entry, ttlMinutes) {
  return !entry || Date.now() - entry.fetchedAt > ttlMinutes * 60_000;
}

/**
 * Best-effort guard so several new tabs opened at once don't all hit the
 * Search API (30 req/min). Not atomic, but good enough for a single user.
 */
export async function tryAcquireRefreshLock() {
  const { [LOCK_KEY]: lockedAt } = await browser.storage.local.get(LOCK_KEY);
  if (lockedAt && Date.now() - lockedAt < LOCK_MS) return false;
  await browser.storage.local.set({ [LOCK_KEY]: Date.now() });
  return true;
}

export async function releaseRefreshLock() {
  await browser.storage.local.remove(LOCK_KEY);
}

export const CACHE_STORAGE_KEY = CACHE_KEY;
