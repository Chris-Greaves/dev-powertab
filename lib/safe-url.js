/**
 * Defence in depth: only render links and images that point where we expect,
 * rather than trusting whatever the API (or the cache) hands us.
 */

/** Returns the normalised URL if it's https on one of `hosts`, otherwise null. */
export function safeUrl(url, hosts) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && hosts.includes(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

export const safeGitHubUrl = (url) => safeUrl(url, ["github.com"]);

export const safeAvatarUrl = (url) => safeUrl(url, ["avatars.githubusercontent.com"]);

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Builds https://github.com/owner/repo from "owner/repo", or null if it doesn't look like one. */
export function repoUrl(fullName) {
  return REPO_PATTERN.test(fullName) ? `https://github.com/${fullName}` : null;
}
