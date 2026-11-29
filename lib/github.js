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

export async function ghFetch(path, token) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch (err) {
    throw new GitHubError(`Couldn't reach GitHub: ${err.message}`, { kind: "network" });
  }

  if (res.ok) return res.json();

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

function mapPR(item) {
  return {
    id: item.id,
    number: item.number,
    title: item.title,
    url: item.html_url,
    repo: item.repository_url.replace(`${API}/repos/`, ""),
    author: item.user?.login ?? "unknown",
    avatar: item.user?.avatar_url ?? "",
    createdAt: item.created_at,
    draft: Boolean(item.draft),
    comments: item.comments,
    labels: (item.labels || []).map((l) => ({ name: l.name, color: l.color })),
  };
}

export async function searchOpenPRs(query, token) {
  const q = `is:pr is:open archived:false ${query}`.trim();
  const params = new URLSearchParams({ q, sort: "created", order: "desc", per_page: "50" });
  const data = await ghFetch(`/search/issues?${params}`, token);
  return data.items.map(mapPR);
}

export function getMyPRs(token) {
  return searchOpenPRs("author:@me", token);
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
