import "./lib/browser-shim.js";
import { getSettings, saveSettings, parseUsernames } from "./lib/settings.js";
import { clearCache } from "./lib/cache.js";
import { checkAccess, requiredAccess } from "./lib/access.js";
import { clearSeen } from "./lib/glance.js";

const $ = (id) => document.getElementById(id);

// Result of the last "Test connection", kept so the access table can be
// re-rendered when features are toggled without losing the rows already tested.
let lastCheck = null;

function setStatus(id, text, kind = "") {
  $(id).textContent = text;
  $(id).className = kind;
}

/** Settings as currently entered in the form (not necessarily saved yet). */
function formSettings() {
  return {
    token: $("token").value.trim(),
    isPartOfTeam: $("is-part-of-team").checked,
    teammates: parseUsernames($("teammates").value),
    org: $("org").value.trim(),
    ttlMinutes: Math.min(120, Math.max(1, Number($("ttl").value) || 5)),
    excludeSelfFromTeam: $("exclude-self").checked,
    useProjects: $("use-projects").checked,
    projectStatusField: $("status-field").value.trim() || "Status",
    projectName: $("project-name").value.trim(),
  };
}

const STATE_TEXT = {
  ok: ["✓ Granted", "ok"],
  missing: ["✗ Missing", "err"],
  unknown: ["? Couldn't check", "warn"],
};

function renderAccess() {
  const rows = requiredAccess(formSettings()).map((req) => {
    const result = lastCheck?.results[req.id];
    const [text, kind] = result ? STATE_TEXT[result.state] : ["Not tested", "muted"];
    const td = (content, className = "") => {
      const cell = document.createElement("td");
      if (className) cell.className = className;
      cell.append(content);
      return cell;
    };
    const state = td(text, `state ${kind}`);
    if (result?.note) {
      const note = document.createElement("span");
      note.className = "note";
      note.textContent = result.note;
      state.append(note);
    }
    const tr = document.createElement("tr");
    tr.append(
      td(req.label),
      td(req.usedFor),
      td(req.fineGrained, lastCheck?.type === "fine-grained" ? "active" : ""),
      td(req.classic, lastCheck?.type === "classic" ? "active" : ""),
      state
    );
    return tr;
  });
  $("access-rows").replaceChildren(...rows);
}

function syncProjectsVisibility() {
  $("projects-settings").hidden = !$("use-projects").checked;
  renderAccess();
}

function syncTeamVisibility() {
  $("team-settings").hidden = !$("is-part-of-team").checked;
  renderAccess();
}

async function load() {
  const s = await getSettings();
  $("token").value = s.token;
  $("is-part-of-team").checked = s.isPartOfTeam;
  $("teammates").value = s.teammates.join("\n");
  $("org").value = s.org;
  $("ttl").value = s.ttlMinutes;
  $("exclude-self").checked = s.excludeSelfFromTeam;
  $("use-projects").checked = s.useProjects;
  $("status-field").value = s.projectStatusField;
  $("project-name").value = s.projectName;
  syncTeamVisibility();
  syncProjectsVisibility();
}

$("is-part-of-team").addEventListener("change", syncTeamVisibility);
$("use-projects").addEventListener("change", syncProjectsVisibility);

// A different token or org invalidates the last test.
for (const id of ["token", "org"]) {
  $(id).addEventListener("input", () => {
    if (!lastCheck) return;
    lastCheck = null;
    setStatus("test-status", "");
    renderAccess();
  });
}

$("test").addEventListener("click", async () => {
  const settings = formSettings();
  if (!settings.token) return setStatus("test-status", "Enter a token first.", "err");
  setStatus("test-status", "Testing…");
  $("test").disabled = true;
  try {
    lastCheck = await checkAccess(settings.token, settings);
    const states = Object.values(lastCheck.results).map((r) => r.state);
    const missingCount = states.filter((s) => s === "missing").length;
    const unknownCount = states.filter((s) => s === "unknown").length;

    const parts = [`Connected as ${lastCheck.login} (${lastCheck.type} token).`];
    if (lastCheck.scopes) parts.push(`Scopes: ${lastCheck.scopes.join(", ") || "none"}.`);
    if (lastCheck.testedAgainst) parts.push(`Tested against ${lastCheck.testedAgainst}.`);
    if (missingCount) parts.push(`${missingCount} required permission${missingCount === 1 ? " is" : "s are"} missing.`);
    else if (unknownCount) parts.push("Some permissions couldn't be checked.");
    else parts.push("Everything required is granted.");

    setStatus("test-status", `${missingCount ? "⚠" : "✓"} ${parts.join(" ")}`, missingCount ? "err" : "ok");
  } catch (err) {
    lastCheck = null;
    setStatus("test-status", err.message, "err");
  } finally {
    $("test").disabled = false;
    renderAccess();
  }
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await saveSettings(formSettings());
  await clearCache();
  await clearSeen();
  await load(); // show normalised values
  setStatus("status", "Saved. Open a new tab to see your dashboard.", "ok");
});

load();
