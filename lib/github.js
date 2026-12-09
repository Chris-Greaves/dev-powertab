const API = "https://api.github.com";

// GitHub rejects search queries longer than 256 chars, so batch usernames.
const MAX_QUERY_LENGTH = 240;

export class GitHubError extends Error {
  constructor(message, { status, kind } = {}) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
    this.kind = kind; // "auth" | "rate-limit" | "sso" | "http" | "network"
  }
}

export async function ghFetch(path, token, init = {}) {
  return (await ghRequest(path, token, init)).data;
}

/** Like ghFetch, but also returns the response headers (e.g. X-OAuth-Scopes). */
export async function ghRequest(path, token, init = {}) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...init.headers,
      },
    });
  } catch (err) {
    throw new GitHubError(`Couldn't reach GitHub: ${err.message}`, { kind: "network" });
  }

  if (res.ok) return { data: await res.json(), headers: res.headers };

  const body = await res.json().catch(() => ({}));
  const msg = body.message || res.statusText;

  if (res.status === 401) {
    throw new GitHubError("GitHub rejected the token. Check it in Settings.", { status: 401, kind: "auth" });
  }
  if (res.status === 403 && res.headers.get("x-github-sso")) {
    throw new GitHubError(
      "This token isn't authorised for your organisation's SAML SSO. Authorise it on GitHub (Settings → Tokens → Configure SSO).",
      { status: 403, kind: "sso" }
    );
  }
  if (res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0")) {
    const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
    const when = reset ? ` Resets at ${new Date(reset).toLocaleTimeString()}.` : "";
    throw new GitHubError(`GitHub rate limit reached.${when}`, { status: res.status, kind: "rate-limit" });
  }
  throw new GitHubError(`GitHub API error ${res.status}: ${msg}`, { status: res.status, kind: "http" });
}

export function getCurrentUser(token) {
  return ghFetch("/user", token);
}

/** Search results for PRs and issues share a shape, so one mapper serves both. */
function mapItem(item) {
  return {
    id: item.id,
    number: item.number,
    title: item.title,
    url: item.html_url,
    repo: item.repository_url.replace(`${API}/repos/`, ""),
    author: item.user?.login ?? "unknown",
    avatar: item.user?.avatar_url ?? "",
    createdAt: item.created_at,
    updatedAt: item.updated_at,
    draft: Boolean(item.draft),
    comments: item.comments,
    labels: (item.labels || []).map((l) => ({ name: l.name, color: l.color })),
  };
}

async function search(q, token, sort) {
  const params = new URLSearchParams({ q, sort, order: "desc", per_page: "50" });
  const data = await ghFetch(`/search/issues?${params}`, token);
  return data.items.map(mapItem);
}

/** Open issues matching a search qualifier (e.g. "assignee:@me"), most recently updated first. */
export function searchOpenIssues(query, token) {
  return search(`is:issue is:open archived:false ${query}`.trim(), token, "updated");
}

const PRS_QUERY = `
query ($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        databaseId number title url createdAt updatedAt isDraft reviewDecision
        repository { nameWithOwner }
        author { login avatarUrl }
        comments { totalCount }
        labels(first: 10) { nodes { name color } }
      }
    }
  }
}`;

/** reviewDecision is "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null. */
function mapPullRequest(node) {
  return {
    id: node.databaseId,
    number: node.number,
    title: node.title,
    url: node.url,
    repo: node.repository.nameWithOwner,
    author: node.author?.login ?? "unknown",
    avatar: node.author?.avatarUrl ?? "",
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    draft: Boolean(node.isDraft),
    comments: node.comments.totalCount,
    labels: (node.labels?.nodes || []).map((l) => ({ name: l.name, color: l.color })),
    reviewDecision: node.reviewDecision ?? null,
  };
}

/**
 * PRs matching a search qualifier, with each one's review decision included via
 * GraphQL so the UI can show "Approved" without a per-PR follow-up call.
 */
export async function searchOpenPRs(query, token) {
  const q = `is:pr is:open archived:false ${query} sort:created-desc`.trim();
  const data = await ghGraphQL(PRS_QUERY, { q }, token);
  return data.search.nodes.filter((n) => n?.number).map(mapPullRequest);
}

export function getMyPRs(token) {
  return searchOpenPRs("author:@me", token);
}

export function getMentionedPRs(token) {
  return searchOpenPRs("mentions:@me", token);
}

/** Splits usernames into groups whose `author:x author:y` query stays under the length limit. */
export function batchAuthors(usernames, suffix = "") {
  const base = `is:pr is:open archived:false ${suffix}`.length;
  const batches = [];
  let current = [];
  let length = base;
  for (const user of usernames) {
    const term = ` author:${user}`;
    if (current.length && length + term.length > MAX_QUERY_LENGTH) {
      batches.push(current);
      current = [];
      length = base;
    }
    current.push(user);
    length += term.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

export async function getTeamPRs(usernames, token, { org = "" } = {}) {
  if (!usernames.length) return [];
  const orgFilter = org ? `org:${org}` : "";
  const batches = batchAuthors(usernames, orgFilter);

  // Repeated author: qualifiers are ORed by GitHub search.
  const results = await Promise.all(
    batches.map((batch) =>
      searchOpenPRs(`${batch.map((u) => `author:${u}`).join(" ")} ${orgFilter}`, token)
    )
  );

  const byId = new Map();
  for (const pr of results.flat()) byId.set(pr.id, pr);
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ---------- GitHub Projects (GraphQL) ----------

/**
 * GraphQL answers most errors with HTTP 200 and an `errors` array, sometimes
 * alongside partial data. A token without project access still gets its
 * issues back, just with null project items, so only fail when there's no data.
 */
export async function ghGraphQL(query, variables, token) {
  const body = await ghFetch("/graphql", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (body.errors?.length) {
    if (body.errors.some((e) => e.type === "RATE_LIMITED")) {
      throw new GitHubError("GitHub GraphQL rate limit reached.", { kind: "rate-limit" });
    }
    if (!body.data) {
      throw new GitHubError(`GitHub GraphQL error: ${body.errors[0].message}`, { kind: "http" });
    }
    console.warn("GitHub GraphQL returned partial data", body.errors);
  }
  return body.data;
}

const ISSUES_QUERY = `
query ($q: String!, $field: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes {
      ... on Issue {
        databaseId number title url createdAt updatedAt
        repository { nameWithOwner }
        author { login avatarUrl }
        comments { totalCount }
        labels(first: 10) { nodes { name color } }
        projectItems(first: 10) {
          nodes {
            project { title }
            fieldValueByName(name: $field) {
              ... on ProjectV2ItemFieldSingleSelectValue { name color }
            }
          }
        }
      }
    }
  }
}`;

// Project option colours are an enum, not hex, so map them onto label-style colours.
const PROJECT_COLORS = {
  GRAY: "6e7781",
  BLUE: "0969da",
  GREEN: "1a7f37",
  YELLOW: "d4a72c",
  ORANGE: "e16f24",
  RED: "cf222e",
  PINK: "bf3989",
  PURPLE: "8250df",
};

export function mapProjectIssue(node, { projectName = "" } = {}) {
  const wanted = projectName.trim().toLowerCase();
  const statuses = (node.projectItems?.nodes || [])
    .filter((item) => item?.fieldValueByName?.name)
    .filter((item) => !wanted || item.project?.title?.toLowerCase() === wanted)
    .map((item) => ({
      project: item.project?.title ?? "",
      name: item.fieldValueByName.name,
      color: PROJECT_COLORS[item.fieldValueByName.color] ?? PROJECT_COLORS.GRAY,
    }));
  return {
    id: node.databaseId,
    number: node.number,
    title: node.title,
    url: node.url,
    repo: node.repository.nameWithOwner,
    author: node.author?.login ?? "unknown",
    avatar: node.author?.avatarUrl ?? "",
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    draft: false,
    comments: node.comments.totalCount,
    labels: (node.labels?.nodes || []).map((l) => ({ name: l.name, color: l.color })),
    statuses,
  };
}

/** Same issues as searchOpenIssues, plus each one's status on your GitHub Projects boards. */
export async function getIssuesWithStatus(qualifier, token, { statusField = "Status", projectName = "" } = {}) {
  const data = await ghGraphQL(
    ISSUES_QUERY,
    { q: `is:issue is:open archived:false ${qualifier} sort:updated-desc`, field: statusField || "Status" },
    token
  );
  return data.search.nodes.filter((n) => n?.number).map((n) => mapProjectIssue(n, { projectName }));
}
