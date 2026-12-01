/**
 * "At a glance" widgets: a headline number per feature and how it changed since
 * you last looked at a new tab.
 *
 * To add a widget, add an entry to WIDGETS. `items(data)` returns the things it
 * counts from the cached dashboard data; each needs a stable `id` so changes can
 * be worked out as "new" and "gone" rather than just a difference in totals.
 */

const SEEN_KEY = "glanceSeen";

export const WIDGETS = [
  { id: "team", label: "Team PRs", items: (data) => data.team ?? [], when: (settings) => settings.isPartOfTeam },
  { id: "mine", label: "Open PRs", items: (data) => data.mine ?? [] },
  { id: "assigned", label: "My issues", items: (data) => data.assigned ?? [] },
];

/** What you were shown, stored so the next new tab can compare against it. */
export function snapshot(data, now = Date.now()) {
  const widgets = {};
  for (const w of WIDGETS) widgets[w.id] = w.items(data).map((item) => item.id);
  return { at: now, widgets };
}

/**
 * Change since the previous snapshot. `visible` is what's shown now (e.g. drafts
 * filtered out); `all` is everything fetched, so an item hidden by a filter
 * isn't counted as gone. Returns null when there's nothing to compare against.
 */
export function compare(previousIds, visible, all = visible) {
  if (!Array.isArray(previousIds)) return null;
  const before = new Set(previousIds);
  const nowIds = new Set(all.map((item) => item.id));
  const added = visible.filter((item) => !before.has(item.id)).length;
  const removed = previousIds.filter((id) => !nowIds.has(id)).length;
  return { added, removed, net: added - removed };
}

export async function readSeen() {
  const { [SEEN_KEY]: seen } = await browser.storage.local.get(SEEN_KEY);
  return seen ?? null;
}

export async function writeSeen(data) {
  await browser.storage.local.set({ [SEEN_KEY]: snapshot(data) });
}

/** Changing teammates or the token makes old counts meaningless, so start afresh. */
export async function clearSeen() {
  await browser.storage.local.remove(SEEN_KEY);
}
