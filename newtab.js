import { getSettings } from "./lib/settings.js";
import {
  readCache,
  writeCache,
  isStale,
  tryAcquireRefreshLock,
  releaseRefreshLock,
  CACHE_STORAGE_KEY,
} from "./lib/cache.js";
import { getCurrentUser, getMyPRs, getTeamPRs, getMyTickets, getMyTicketsWithStatus } from "./lib/github.js";
import { safeGitHubUrl, safeAvatarUrl, repoUrl } from "./lib/safe-url.js";

const $ = (id) => document.getElementById(id);

let lastFetchedAt = null;
let currentData = null; // last data rendered, re-filtered locally when toggles change
let hideDrafts = false;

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

/** A ticket's column on a GitHub Projects board, coloured like the board shows it. */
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
 * One row for a PR or a ticket. PRs show the author's avatar and when they were
 * opened; tickets are all assigned to you, so they skip the avatar and show
 * when they were last updated instead.
 */
function itemRow(pr, { ticket = false } = {}) {
  const timeField = ticket ? pr.updatedAt : pr.createdAt;
  const avatar = safeAvatarUrl(pr.avatar);
  return el(
    "li",
    { className: ticket ? "pr no-avatar" : "pr" },
    ticket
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
        pr.draft && el("span", { className: "badge" }, "Draft"),
        ...(pr.statuses || []).map(statusBadge)
      ),
      el(
        "div",
        { className: "pr-meta" },
        linkOrText(repoUrl(pr.repo), pr.repo),
        ticket ? ` #${pr.number} · updated ` : ` #${pr.number} · ${pr.author} · `,
        el("time", { datetime: timeField, title: new Date(timeField).toLocaleString() }, relativeTime(timeField)),
        pr.comments ? ` · 💬 ${pr.comments}` : ""
      ),
      pr.labels.length ? el("div", { className: "labels" }, ...pr.labels.map(labelBadge)) : null
    )
  );
}

function renderList(listId, countId, allPrs, emptyText) {
  const prs = hideDrafts ? allPrs.filter((pr) => !pr.draft) : allPrs;
  const hidden = allPrs.length - prs.length;
  const hiddenNote = hidden ? ` (${hidden} draft${hidden === 1 ? "" : "s"} hidden)` : "";

  $(listId).replaceChildren(
    ...(prs.length ? prs.map((pr) => itemRow(pr)) : [el("li", { className: "empty" }, emptyText + hiddenNote)])
  );
  $(countId).textContent = String(prs.length);
  $(countId).title = hidden ? `${hidden} hidden draft${hidden === 1 ? "" : "s"}` : "";
}

function renderTickets(tickets) {
  $("tickets-list").replaceChildren(
    ...(tickets.length
      ? tickets.map((t) => itemRow(t, { ticket: true }))
      : [el("li", { className: "empty" }, "No open issues assigned to you.")])
  );
  $("tickets-count").textContent = String(tickets.length);
}

function renderPlaceholder(text) {
  for (const [listId, countId] of [
    ["team-list", "team-count"],
    ["mine-list", "mine-count"],
    ["tickets-list", "tickets-count"],
  ]) {
    $(listId).replaceChildren(el("li", { className: "empty" }, text));
    $(countId).textContent = "";
  }
}

function renderData(data, settings) {
  currentData = data;
  const teamEmpty = settings.teammates.length
    ? "No open PRs from your team."
    : "No teammates configured yet. Add some in Settings.";
  renderList("team-list", "team-count", data.team, teamEmpty);
  renderList("mine-list", "mine-count", data.mine, "You have no open PRs.");
  renderTickets(data.tickets ?? []);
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

async function fetchAll(settings) {
  const me = await getCurrentUser(settings.token);
  const teammates = settings.excludeSelfFromTeam
    ? settings.teammates.filter((u) => u.toLowerCase() !== me.login.toLowerCase())
    : settings.teammates;

  const [mine, team, tickets] = await Promise.all([
    getMyPRs(settings.token),
    getTeamPRs(teammates, settings.token, { org: settings.org }),
    settings.useProjects
      ? getMyTicketsWithStatus(settings.token, {
          statusField: settings.projectStatusField,
          projectName: settings.projectName,
        })
      : getMyTickets(settings.token),
  ]);
  return { login: me.login, mine, team, tickets };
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

/** Team PRs / My PRs tabs. Always opens on Team PRs; switching is purely local. */
function setupTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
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

/** Same frequent + pinned sites Firefox shows on its own new tab page. Local only, no API cost. */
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

  $("open-settings").addEventListener("click", () => browser.runtime.openOptionsPage());
  setupTabs();
  renderTopSites(); // independent of GitHub config; not awaited so PRs render in parallel

  if (!settings.token) {
    renderPlaceholder("Not configured.");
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

  const cached = await readCache();
  if (cached) {
    lastFetchedAt = cached.fetchedAt;
    renderData(cached.data, settings);
    renderUpdated();
  } else {
    renderPlaceholder("Loading…");
  }

  setInterval(renderUpdated, 60_000);

  // Caches written before tickets existed have no `tickets` key; refresh those straight away.
  if (isStale(cached, settings.ttlMinutes) || !cached?.data?.tickets) {
    await refresh(settings, { force: !cached });
  }
}

main();
