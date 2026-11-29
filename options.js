import { getSettings, saveSettings, parseUsernames } from "./lib/settings.js";
import { clearCache } from "./lib/cache.js";
import { getCurrentUser } from "./lib/github.js";

const $ = (id) => document.getElementById(id);

function setStatus(text, kind = "") {
  const status = $("status");
  status.textContent = text;
  status.className = kind;
}

async function load() {
  const s = await getSettings();
  $("token").value = s.token;
  $("teammates").value = s.teammates.join("\n");
  $("org").value = s.org;
  $("ttl").value = s.ttlMinutes;
  $("exclude-self").checked = s.excludeSelfFromTeam;
}

$("test").addEventListener("click", async () => {
  const token = $("token").value.trim();
  if (!token) return setStatus("Enter a token first.", "err");
  setStatus("Testing…");
  try {
    const user = await getCurrentUser(token);
    setStatus(`✓ Connected as ${user.login}`, "ok");
  } catch (err) {
    setStatus(err.message, "err");
  }
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const ttl = Math.min(120, Math.max(1, Number($("ttl").value) || 5));
  await saveSettings({
    token: $("token").value.trim(),
    teammates: parseUsernames($("teammates").value),
    org: $("org").value.trim(),
    ttlMinutes: ttl,
    excludeSelfFromTeam: $("exclude-self").checked,
  });
  await clearCache();
  await load(); // show normalised values
  setStatus("Saved. Open a new tab to see your dashboard.", "ok");
});

load();
