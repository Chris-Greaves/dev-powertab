/**
 * Fabricated data for taking store-listing screenshots without exposing the
 * real GitHub account's PRs/issues. Not wired up by default — see
 * newtab.js's fetchAll, which is swapped to call buildDemoData() on this branch.
 * This branch/file is not meant to be merged into main.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let nextId = 1;
const id = () => nextId++;

function item({ number, title, repo, author, draft = false, comments = 0, labels = [], ageHours, updatedHoursAgo }) {
  const now = Date.now();
  const createdAt = new Date(now - ageHours * HOUR).toISOString();
  const updatedAt = new Date(now - (updatedHoursAgo ?? ageHours / 4) * HOUR).toISOString();
  return {
    id: id(),
    number,
    title,
    url: "", // set by pr()/issue() below
    repo,
    author,
    avatar: "", // left blank on purpose: falls back to the plain placeholder, no real photos
    createdAt,
    updatedAt,
    draft,
    comments,
    labels,
  };
}

function pr(opts) {
  return { ...item(opts), url: `https://github.com/${opts.repo}/pull/${opts.number}` };
}

function issue(opts) {
  return { ...item(opts), url: `https://github.com/${opts.repo}/issues/${opts.number}` };
}

const L = {
  bug: { name: "bug", color: "d73a4a" },
  priorityHigh: { name: "priority: high", color: "b60205" },
  enhancement: { name: "enhancement", color: "a2eeef" },
  needsReview: { name: "needs review", color: "fbca04" },
  feature: { name: "feature", color: "7057ff" },
  refactor: { name: "refactor", color: "0e8a16" },
  chore: { name: "chore", color: "cfd3d7" },
  flaky: { name: "flaky", color: "e99695" },
  discussion: { name: "discussion", color: "d4c5f9" },
  docs: { name: "docs", color: "0075ca" },
  performance: { name: "performance", color: "f9a825" },
};

/** Rebuilt on every call so relative timestamps ("3h ago") stay fresh across a screenshot session. */
export function buildDemoData() {
  nextId = 1;
  const api = "northwind-labs/dashboard-api";
  const ui = "northwind-labs/dashboard-ui";

  return {
    login: "demo-user",
    team: [
      pr({ number: 214, title: "Fix pagination bug in search results", repo: api, author: "alexr", comments: 3, labels: [L.bug, L.priorityHigh], ageHours: 5 }),
      pr({ number: 88, title: "Add dark mode support", repo: ui, author: "priyak", comments: 7, labels: [L.enhancement], ageHours: 20 }),
      pr({ number: 90, title: "WIP: migrate build to Vite", repo: ui, author: "jordanm", draft: true, comments: 1, ageHours: 2 }),
      pr({ number: 215, title: "Update dependency graph visualisation", repo: api, author: "samc", comments: 0, labels: [L.enhancement, L.needsReview], ageHours: 48 }),
    ],
    mine: [
      pr({ number: 216, title: "Add CSV export for weekly report", repo: api, author: "demo-user", comments: 2, labels: [L.feature], ageHours: 9 }),
      pr({ number: 91, title: "Refactor settings page validation", repo: ui, author: "demo-user", comments: 5, labels: [L.refactor], ageHours: 30 }),
      pr({ number: 92, title: "Bump eslint to v9", repo: ui, author: "demo-user", draft: true, comments: 0, labels: [L.chore], ageHours: 1 }),
    ],
    mentioned: [
      pr({ number: 217, title: "Investigate flaky e2e test", repo: api, author: "priyak", comments: 4, labels: [L.bug, L.flaky], ageHours: 14 }),
      pr({ number: 93, title: "Proposal: unify error banner component", repo: ui, author: "samc", comments: 1, labels: [L.discussion], ageHours: 70 }),
    ],
    assigned: [
      issue({ number: 301, title: "Top sites tile doesn't show favicon fallback on Firefox", repo: ui, author: "alexr", comments: 2, labels: [L.bug], ageHours: 60, updatedHoursAgo: 3 }),
      issue({ number: 118, title: "Document GitHub Projects integration", repo: api, author: "demo-user", comments: 0, labels: [L.docs], ageHours: 100, updatedHoursAgo: 8 }),
      issue({ number: 119, title: "Investigate rate limit handling for large teams", repo: api, author: "jordanm", comments: 6, labels: [L.bug, L.performance], ageHours: 200, updatedHoursAgo: 1 }),
    ],
    created: [
      issue({ number: 302, title: "Add keyboard shortcut to refresh", repo: ui, author: "demo-user", comments: 3, labels: [L.enhancement], ageHours: 400, updatedHoursAgo: 12 }),
    ],
    involved: [
      issue({ number: 120, title: "Spike: cache invalidation strategy", repo: api, author: "samc", comments: 8, labels: [L.discussion], ageHours: 250, updatedHoursAgo: 5 }),
      issue({ number: 121, title: "Settings: allow multiple GitHub orgs", repo: api, author: "priyak", comments: 2, labels: [L.enhancement], ageHours: 90, updatedHoursAgo: 20 }),
    ],
  };
}
