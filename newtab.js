import "./lib/browser-shim.js";
import { getSettings } from "./lib/settings.js";
import {
  readCache,
  writeCache,
  isStale,
  tryAcquireRefreshLock,
  releaseRefreshLock,
  CACHE_STORAGE_KEY,
} from "./lib/cache.js";
import {
  getCurrentUser,
  getMyPRs,
  getMentionedPRs,
  getTeamPRs,
  searchOpenIssues,
  getIssuesWithStatus,
} from "./lib/github.js";
import { WIDGETS, compare, readSeen, writeSeen } from "./lib/glance.js";
import { safeGitHubUrl, safeAvatarUrl, repoUrl } from "./lib/safe-url.js";
import { buildDemoData } from "./lib/fixtures.js"; // screenshots-demo-data branch only — do not merge

const $ = (id) => document.getElementById(id);

let lastFetchedAt = null;
let currentData = null; // last data rendered, re-filtered locally when toggles change
let hideDrafts = false;
// What the previous new tab showed. Loaded once, so this tab keeps showing the
// change even after it records its own view for the next tab.
let seenBaseline = null;

// UI preferences live under their own key, so changing them never touches
// settings (which would reload the page and clear the cache) or the API.
const UI_PREFS_KEY = "uiPrefs";

// ---------- rendering ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "className") node.className = value;
    else if (key === "style") Object.assign(node.style, value);
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function relativeTime(iso, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  const units = [
    ["y", 365 * 86400],
    ["mo", 30 * 86400],
    ["d", 86400],
    ["h", 3600],
    ["m", 60],
  ];
  for (const [suffix, size] of units) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${suffix} ago`;
  }
  return "just now";
}

function labelBadge({ name, color }) {
  const hex = /^[0-9a-f]{6}$/i.test(color) ? color : "8d96a0";
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return el(
    "span",
    {
      className: "badge",
      style: {
        backgroundColor: `#${hex}`,
        borderColor: `#${hex}`,
        color: luminance > 0.6 ? "#1f2328" : "#ffffff",
      },
    },
    name
  );
}

/** An issue's column on a GitHub Projects board, coloured like the board shows it. */
function statusBadge({ project, name, color }) {
  const badge = labelBadge({ name, color });
  badge.classList.add("status");
  if (project) badge.title = project;
  return badge;
}

/** A link if the URL passed validation, otherwise plain text. */
function linkOrText(href, text) {
  return href ? el("a", { href }, text) : el("span", {}, text);
}

/**
 * One row for a PR or an issue. PRs show the author's avatar and when they were
 * opened; issues are all about you (assigned/created/involved), so they skip
 * the avatar and show when they were last updated instead.
 */
function itemRow(pr, { issue = false, isNew = false } = {}) {
  const timeField = issue ? pr.updatedAt : pr.createdAt;
  const avatar = safeAvatarUrl(pr.avatar);
  return el(
    "li",
    { className: ["pr", issue && "no-avatar", isNew && "new"].filter(Boolean).join(" ") },
    issue
      ? null
      : avatar
        ? el("img", { className: "avatar", src: avatar, alt: pr.author, title: pr.author, loading: "lazy" })
        : el("span", { className: "avatar" }),
    el(
      "div",
      {},
      el(
        "div",
        { className: "pr-title" },
        linkOrText(safeGitHubUrl(pr.url), pr.title),
        isNew && el("span", { className: "badge new", title: "New since you last looked" }, "New"),
        pr.draft && el("span", { className: "badge" }, "Draft"),
        ...(pr.statuses || []).map(statusBadge)
      ),
      el(
        "div",
        { className: "pr-meta" },
        linkOrText(repoUrl(pr.repo), pr.repo),
        issue ? ` #${pr.number} · updated ` : ` #${pr.number} · ${pr.author} · `,
        el("time", { datetime: timeField, title: new Date(timeField).toLocaleString() }, relativeTime(timeField)),
        pr.comments ? ` · 💬 ${pr.comments}` : ""
      ),
      pr.labels.length ? el("div", { className: "labels" }, ...pr.labels.map(labelBadge)) : null
    )
  );
}

/**
 * Tells whether an item wasn't on screen last time, for a list that has a glance
 * widget. Nothing is new on a first look, or for lists without a widget.
 */
function newChecker(widgetId) {
  const ids = seenBaseline?.widgets?.[widgetId];
  if (!Array.isArray(ids)) return () => false;
  const seen = new Set(ids);
  return (item) => !seen.has(item.id);
}

function renderList(listId, countId, allPrs, emptyText, widgetId) {
  const isNew = newChecker(widgetId);
  const prs = hideDrafts ? allPrs.filter((pr) => !pr.draft) : allPrs;
  const hidden = allPrs.length - prs.length;
  const hiddenNote = hidden ? ` (${hidden} draft${hidden === 1 ? "" : "s"} hidden)` : "";

  $(listId).replaceChildren(
    ...(prs.length ? prs.map((pr) => itemRow(pr, { isNew: isNew(pr) })) : [el("li", { className: "empty" }, emptyText + hiddenNote)])
  );
  $(countId).textContent = String(prs.length);
  $(countId).title = hidden ? `${hidden} hidden draft${hidden === 1 ? "" : "s"}` : "";
}

function renderIssues(listId, countId, issues, emptyText, widgetId) {
  const isNew = newChecker(widgetId);
  $(listId).replaceChildren(
    ...(issues.length
      ? issues.map((i) => itemRow(i, { issue: true, isNew: isNew(i) }))
      : [el("li", { className: "empty" }, emptyText)])
  );
  $(countId).textContent = String(issues.length);
}

// ---------- at a glance ----------

const SEEN_AFTER_MS = 3000;
let seenTimer = null;

function changeLine(change, seenAt) {
  if (!change) return el("div", { className: "widget-change muted" }, "First look");
  const { added, removed, net } = change;
  const since = `since ${new Date(seenAt).toLocaleString()}`;
  const title = `${added} new, ${removed} gone ${since}`;
  if (!net) {
    return el("div", { className: "widget-change muted", title }, added ? "No net change" : "No change since last look");
  }
  return el(
    "div",
    { className: `widget-change ${net > 0 ? "up" : "down"}`, title },
    `${net > 0 ? "▲" : "▼"} ${Math.abs(net)} since last look`
  );
}

/** One tile per widget. Without data (loading), shows a dash and no change. */
function renderGlance(data, settings) {
  const tiles = WIDGETS.filter((w) => !w.when || w.when(settings)).map((w) => {
    const all = data ? w.items(data) : null;
    const visible = all && hideDrafts ? all.filter((item) => !item.draft) : all;
    const change = all ? compare(seenBaseline?.widgets?.[w.id], visible, all) : null;
    return el(
      "div",
      { className: "widget" },
      el("div", { className: "widget-label" }, w.label),
      el("div", { className: "widget-value" }, visible ? String(visible.length) : "–"),
      all ? changeLine(change, seenBaseline?.at) : null
    );
  });
  $("glance").replaceChildren(...tiles);
}

/** Record what's on screen once it's been visible for a moment, for the next tab to compare against. */
function markSeenSoon() {
  clearTimeout(seenTimer);
  if (!currentData || document.visibilityState !== "visible") return;
  const data = currentData;
  seenTimer = setTimeout(() => writeSeen(data).catch(console.error), SEEN_AFTER_MS);
}

function renderPlaceholder(text) {
  for (const [listId, countId] of [
    ["team-list", "team-count"],
    ["mine-list", "mine-count"],
    ["mentioned-list", "mentioned-count"],
    ["assigned-list", "assigned-count"],
    ["created-list", "created-count"],
    ["involved-list", "involved-count"],
  ]) {
    const list = $(listId);
    if (!list) continue; // team-list/team-count are removed entirely when not part of a team
    list.replaceChildren(el("li", { className: "empty" }, text));
    $(countId).textContent = "";
  }
}

function renderData(data, settings) {
  currentData = data;
  if (settings.isPartOfTeam) {
    const teamEmpty = settings.teammates.length
      ? "No open PRs from your team."
      : "No teammates configured yet. Add some in Settings.";
    renderList("team-list", "team-count", data.team, teamEmpty, "team");
  }
  renderList("mine-list", "mine-count", data.mine, "You have no open PRs.", "mine");
  renderList("mentioned-list", "mentioned-count", data.mentioned, "No open PRs mention you.");
  renderIssues("assigned-list", "assigned-count", data.assigned ?? [], "No open issues assigned to you.", "assigned");
  renderIssues("created-list", "created-count", data.created ?? [], "No open issues created by you.");
  renderIssues("involved-list", "involved-count", data.involved ?? [], "No open issues involve you.");
  renderGlance(data, settings);
  markSeenSoon();
}

function renderUpdated() {
  $("updated").textContent = lastFetchedAt ? `Updated ${relativeTime(lastFetchedAt)}` : "";
}

function showBanner(content, { error = false } = {}) {
  const banner = $("banner");
  banner.replaceChildren(...[content].flat());
  banner.classList.toggle("error", error);
  banner.hidden = false;
}

function hideBanner() {
  $("banner").hidden = true;
}

function settingsLink(text = "Open Settings") {
  const a = el("a", { href: "#" }, text);
  a.addEventListener("click", (e) => {
    e.preventDefault();
    browser.runtime.openOptionsPage();
  });
  return a;
}

// ---------- data ----------

function fetchIssues(qualifier, settings) {
  return settings.useProjects
    ? getIssuesWithStatus(qualifier, settings.token, {
        statusField: settings.projectStatusField,
        projectName: settings.projectName,
      })
    : searchOpenIssues(qualifier, settings.token);
}

async function fetchAll(settings) {
  // Fabricated data for store-listing screenshots — skips the real GitHub calls
  // entirely so no real PRs/issues are ever fetched or shown.
  return buildDemoData();

  const me = await getCurrentUser(settings.token);
  const teammates = settings.excludeSelfFromTeam
    ? settings.teammates.filter((u) => u.toLowerCase() !== me.login.toLowerCase())
    : settings.teammates;

  const [mine, mentioned, team, assigned, created, involved] = await Promise.all([
    getMyPRs(settings.token),
    getMentionedPRs(settings.token),
    settings.isPartOfTeam ? getTeamPRs(teammates, settings.token, { org: settings.org }) : Promise.resolve([]),
    fetchIssues("assignee:@me", settings),
    fetchIssues("author:@me", settings),
    fetchIssues("involves:@me", settings),
  ]);
  return { login: me.login, mine, mentioned, team, assigned, created, involved };
}

async function refresh(settings, { force = false } = {}) {
  if (!force && !(await tryAcquireRefreshLock())) return; // another tab is refreshing
  const button = $("refresh");
  button.disabled = true;
  try {
    const data = await fetchAll(settings);
    await writeCache(data); // storage.onChanged re-renders every open tab
    hideBanner();
  } catch (err) {
    console.error(err);
    const parts = [err.message];
    if (err.kind === "auth" || err.kind === "sso") parts.push(" ", settingsLink());
    showBanner(parts, { error: true });
  } finally {
    await releaseRefreshLock();
    button.disabled = false;
  }
}

// ---------- tabs ----------

/** Each tablist (PR tabs, Issue tabs) switches independently; switching is purely local. */
function setupTabs() {
  for (const tablist of document.querySelectorAll('[role="tablist"]')) {
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    const select = (tab) => {
      for (const t of tabs) {
        const selected = t === tab;
        t.setAttribute("aria-selected", String(selected));
        t.tabIndex = selected ? 0 : -1;
        $(t.getAttribute("aria-controls")).hidden = !selected;
      }
    };
    for (const tab of tabs) {
      tab.addEventListener("click", () => select(tab));
      tab.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const step = e.key === "ArrowRight" ? 1 : -1;
        const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
        select(next);
        next.focus();
      });
    }
  }
}

// ---------- top sites ----------

const TOP_SITES_LIMIT = 8;

function siteName(site) {
  try {
    return new URL(site.url).hostname.replace(/^www\./, "");
  } catch {
    return site.title || site.url;
  }
}

function siteTile(site) {
  const name = siteName(site);
  const icon = el("span", { className: "site-icon" });
  const fallback = () => icon.replaceChildren(name.charAt(0).toUpperCase());
  if (site.favicon) {
    const img = el("img", { src: site.favicon, alt: "" });
    img.addEventListener("error", fallback);
    icon.append(img);
  } else {
    fallback();
  }
  return el(
    "a",
    { className: "site", href: site.url, title: site.title ? `${site.title}\n${site.url}` : site.url },
    icon,
    el("span", { className: "site-name" }, name)
  );
}

/** Same frequent + pinned sites the browser's own new tab page shows. Local only, no API cost. */
async function renderTopSites() {
  try {
    const sites = await browser.topSites.get({ newtab: true, includeFavicon: true });
    const tiles = sites
      .filter((s) => s.type !== "search" && /^https?:/.test(s.url))
      .slice(0, TOP_SITES_LIMIT)
      .map(siteTile);
    $("top-sites").replaceChildren(...tiles);
    $("top-sites").hidden = tiles.length === 0;
  } catch (err) {
    console.error("topSites unavailable", err);
  }
}

// ---------- boot ----------

async function main() {
  const settings = await getSettings();

  if (!settings.isPartOfTeam) {
    $("tab-team")?.remove();
    $("team-list")?.remove();
    $("tab-mine").setAttribute("aria-selected", "true");
    $("tab-mine").tabIndex = 0;
    $("mine-list").hidden = false;
  }

  $("open-settings").addEventListener("click", () => browser.runtime.openOptionsPage());
  setupTabs();
  renderTopSites(); // independent of GitHub config; not awaited so PRs render in parallel

  if (!settings.token) {
    renderPlaceholder("Not configured.");
    $("glance").hidden = true;
    showBanner(["Add a GitHub personal access token to get started. ", settingsLink()]);
    $("refresh").disabled = true;
    $("hide-drafts").disabled = true;
    return;
  }

  $("refresh").addEventListener("click", () => refresh(settings, { force: true }));

  const { [UI_PREFS_KEY]: prefs } = await browser.storage.local.get(UI_PREFS_KEY);
  hideDrafts = Boolean(prefs?.hideDrafts);
  $("hide-drafts").checked = hideDrafts;
  $("hide-drafts").addEventListener("change", (e) => {
    hideDrafts = e.target.checked;
    if (currentData) renderData(currentData, settings);
    browser.storage.local.set({ [UI_PREFS_KEY]: { ...prefs, hideDrafts } });
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    // Keep the toggle in sync across open tabs.
    if (changes[UI_PREFS_KEY]?.newValue) {
      hideDrafts = Boolean(changes[UI_PREFS_KEY].newValue.hideDrafts);
      $("hide-drafts").checked = hideDrafts;
      if (currentData) renderData(currentData, settings);
    }
    if (changes[CACHE_STORAGE_KEY]?.newValue) {
      const entry = changes[CACHE_STORAGE_KEY].newValue;
      lastFetchedAt = entry.fetchedAt;
      renderData(entry.data, settings);
      renderUpdated();
    }
    if (changes.settings) location.reload();
  });

  document.addEventListener("visibilitychange", markSeenSoon);
  seenBaseline = await readSeen();

  const cached = await readCache();
  if (cached) {
    lastFetchedAt = cached.fetchedAt;
    renderData(cached.data, settings);
    renderUpdated();
  } else {
    renderPlaceholder("Loading…");
    renderGlance(null, settings);
  }

  setInterval(renderUpdated, 60_000);

  // Caches written before these fields existed are missing those keys; refresh those straight away.
  if (
    isStale(cached, settings.ttlMinutes) ||
    !cached?.data?.assigned ||
    !cached?.data?.mentioned ||
    !cached?.data?.created ||
    !cached?.data?.involved
  ) {
    await refresh(settings, { force: !cached });
  }
}

main();
