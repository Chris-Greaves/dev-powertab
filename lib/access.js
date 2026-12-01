/**
 * Which token access each feature needs, and a check of what a token actually has.
 *
 * To add a feature that needs more access, add a row to REQUIREMENTS with a
 * `when(settings)` predicate. Settings and the connection test both pick it up.
 */
import { ghFetch, ghRequest, ghGraphQL, GitHubError } from "./github.js";

export const REQUIREMENTS = [
  {
    id: "metadata",
    label: "Metadata",
    usedFor: "Repository names",
    fineGrained: "Metadata: Read-only",
    classic: "(included)",
  },
  {
    id: "pulls",
    label: "Pull requests",
    usedFor: "Team PRs, My PRs and Mentioned PRs",
    fineGrained: "Pull requests: Read-only",
    classic: "repo",
  },
  {
    id: "issues",
    label: "Issues",
    usedFor: "Assigned, created and involved issues",
    fineGrained: "Issues: Read-only",
    classic: "repo",
  },
  {
    id: "projects",
    label: "Projects",
    usedFor: "Ticket status from GitHub Projects",
    fineGrained: "Projects: Read-only (organisation permission)",
    classic: "read:project",
    when: (settings) => settings.useProjects,
  },
];

/** The requirements that apply with these settings, in display order. */
export function requiredAccess(settings) {
  return REQUIREMENTS.filter((r) => !r.when || r.when(settings));
}

const ok = (note = "") => ({ state: "ok", note });
const missing = (note = "") => ({ state: "missing", note });
const unknown = (note = "") => ({ state: "unknown", note });

/** Classic tokens list their scopes in X-OAuth-Scopes; fine-grained tokens don't send it. */
export function tokenType(token, headers) {
  if (token.startsWith("github_pat_")) return "fine-grained";
  if (headers.has("x-oauth-scopes")) return "classic";
  return "fine-grained";
}

export function parseScopes(header) {
  return (header || "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Classic tokens: the scopes header is authoritative, so no probing needed. */
export function checkClassic(scopes, requirements) {
  const has = (s) => scopes.includes(s);
  const repoAccess = has("repo")
    ? ok()
    : missing(
        has("public_repo")
          ? "Only public_repo granted; private repos won't show"
          : "Without repo, only public repos will show"
      );
  const checks = {
    metadata: ok(),
    pulls: repoAccess,
    issues: repoAccess,
    projects: has("read:project") || has("project") ? ok() : missing(),
  };
  return Object.fromEntries(
    requirements.map((r) => [r.id, checks[r.id] ?? unknown("No check for this yet")])
  );
}

/**
 * Fine-grained tokens: GitHub doesn't expose their permissions, so make one
 * cheap read of each kind against a private repo the token can see. A missing
 * permission comes back as 403 "Resource not accessible by personal access token".
 */
async function probe(fn) {
  try {
    await fn();
    return ok();
  } catch (err) {
    if (!(err instanceof GitHubError)) throw err;
    if (err.kind === "sso") return missing("Token isn't authorised for SAML SSO");
    if (err.status === 403) return missing();
    if (err.status === 404 || err.status === 410) return unknown("Couldn't test: feature disabled on the test repo");
    throw err;
  }
}

async function findPrivateRepo(token, org) {
  const path = org
    ? `/orgs/${encodeURIComponent(org)}/repos?type=private&per_page=1`
    : "/user/repos?visibility=private&sort=updated&per_page=1";
  try {
    const [repo] = await ghFetch(path, token);
    return repo ?? null;
  } catch (err) {
    if (err instanceof GitHubError && (err.status === 403 || err.status === 404)) return null;
    throw err;
  }
}

async function probeProjects(token, login) {
  const data = await ghGraphQL(
    "query ($login: String!) { organization(login: $login) { projectsV2(first: 1) { totalCount } } }",
    { login },
    token
  ).catch((err) => {
    if (err instanceof GitHubError && err.kind === "http") return null;
    throw err;
  });
  return data?.organization?.projectsV2 ? ok() : missing();
}

export async function checkFineGrained(token, requirements, { org = "" } = {}) {
  const repo = await findPrivateRepo(token, org);
  const owner = org || (repo?.owner?.type === "Organization" ? repo.owner.login : "");
  const noRepo = unknown("No private repo visible to this token to test against; public repos still work");

  const probes = {
    metadata: async () => ok("Included in every fine-grained token"),
    pulls: async () =>
      repo ? probe(() => ghFetch(`/repos/${repo.full_name}/pulls?per_page=1`, token)) : noRepo,
    issues: async () =>
      repo ? probe(() => ghFetch(`/repos/${repo.full_name}/issues?per_page=1`, token)) : noRepo,
    projects: async () =>
      owner ? probeProjects(token, owner) : unknown("Set the Organisation filter so this can be tested"),
  };

  const entries = await Promise.all(
    requirements.map(async (r) => [r.id, probes[r.id] ? await probes[r.id]() : unknown("No check for this yet")])
  );
  return { results: Object.fromEntries(entries), testedAgainst: repo?.full_name ?? null };
}

/** Full connection test: who the token belongs to, its type, and each requirement's state. */
export async function checkAccess(token, settings) {
  const { data: user, headers } = await ghRequest("/user", token);
  const type = tokenType(token, headers);
  const requirements = requiredAccess(settings);
  if (type === "classic") {
    const scopes = parseScopes(headers.get("x-oauth-scopes"));
    return { login: user.login, type, scopes, results: checkClassic(scopes, requirements), testedAgainst: null };
  }
  const { results, testedAgainst } = await checkFineGrained(token, requirements, { org: settings.org });
  return { login: user.login, type, scopes: null, results, testedAgainst };
}
