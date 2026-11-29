const DEFAULTS = {
  token: "",
  teammates: [],
  org: "",
  ttlMinutes: 5,
  excludeSelfFromTeam: true,
  // GitHub Projects: when on, tickets are fetched with GraphQL so each one can
  // show its board status.
  useProjects: false,
  projectStatusField: "Status",
  projectName: "", // only show status from this board; blank = every board
};

export async function getSettings() {
  const { settings } = await browser.storage.local.get("settings");
  return { ...DEFAULTS, ...(settings || {}) };
}

export async function saveSettings(settings) {
  await browser.storage.local.set({ settings: { ...DEFAULTS, ...settings } });
}

/** Accepts comma, whitespace or newline separated usernames; strips "@" and dupes. */
export function parseUsernames(text) {
  const seen = new Set();
  return text
    .split(/[\s,]+/)
    .map((u) => u.trim().replace(/^@/, ""))
    .filter((u) => u && !seen.has(u.toLowerCase()) && seen.add(u.toLowerCase()));
}
