# Authenticating to GitHub without a hand-created, plaintext-stored PAT

**Repo context** (verified by reading the code, not assumed): Developer Powertab is a Manifest V3 browser extension with `permissions: ["storage", "topSites"]` and `host_permissions: ["https://api.github.com/*"]` ([`manifest.json`](../../manifest.json)). There is no background script and no first-party server anywhere in the repo. `lib/settings.js` reads/writes a plaintext token via `browser.storage.local.set({ settings: { token, ... } })`, `options.js` has the paste-a-token form plus a "Test connection" button, and `lib/access.js` probes whatever token is pasted in to see which scopes/permissions it actually has. [`PRIVACY.md`](../../PRIVACY.md) makes "no telemetry, no proxying, no backend, requests go direct from the browser" an explicit, permanent design commitment — not an accident of the current implementation. Any option below that would require a server-held secret is therefore flagged as a architecture change, not treated as free.

This document asks: can the "paste a PAT" step be replaced with something more like "click a button, briefly interact with GitHub"? And separately: can whatever credential results avoid sitting as long-lived plaintext? These turn out to be two different questions with two different (partial) answers.

---

## 1. GitHub OAuth Device Flow

Primary source: [Authorizing OAuth apps — Device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow) (docs.github.com).

**Must be turned on first.** The app owner has to opt in: *"Before you can use the device flow to authorize and identify users, you must first enable it in your app's settings."* This is a one-time setup step for whoever registers the OAuth App/GitHub App (i.e. the repo maintainer), not something each end user does.

**The flow (verbatim steps from the doc):**
1. The app requests device and user verification codes and gets the authorization URL where the user will enter the user verification code (`POST /login/device/code`).
2. The app prompts the user to enter a user verification code at `https://github.com/login/device`.
3. The app polls for the user authentication status; once the user has authorized the device, the app can make API calls with a new access token.

**No client secret.** The doc states this explicitly: *"For the device flow, you must pass your app's client ID, which you can find on your app settings page. The `client_secret` is not needed for the device flow."* A `client_id` is not confidential (GitHub's own docs describe it as something you "received from GitHub when you registered" and is sent as a plain request parameter) — it is safe to ship embedded in extension code. This is the specific property that makes device flow usable from a pure client, with zero server component: the only thing baked into the extension is a non-secret client ID.

**Token lifetime:** *"The access token expires after eight hours, and the refresh token expires after six months without use."* Refreshing requires another `POST` with the refresh token — doable entirely client-side with `fetch`.

**Rate limits:** 50 code-request submissions per hour per application, and polling faster than the server-specified `interval` triggers a `slow_down` error that adds 5 seconds to the required wait — both straightforward to respect from a `fetch` loop in extension code.

**What the end-user experience looks like:** click "Connect to GitHub" → extension shows an 8-character code and opens `github.com/login/device` (or a tab to it) → user types the code in, confirms the app name/scopes, done. No token to generate, no scope checkboxes to pick, no copy-pasting a 40+ character string. This is materially closer to "click a button" than the current PAT flow.

---

## 2. GitHub web application OAuth flow (confirming it needs a server-held secret)

Primary source: [Authorizing OAuth apps — Web application flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#web-application-flow).

The token-exchange endpoint (`POST /login/oauth/access_token`) parameter table marks `client_secret` as **Required**, described as *"The client secret you received from GitHub for your OAuth app."* The flow is: redirect the user to GitHub → GitHub redirects back with a short-lived `code` → that `code` is exchanged for an access token in a request that must include `client_id` **and** `client_secret` together.

Why this blocks a backend-less extension: the `client_secret` must stay confidential (GitHub's registration flow treats it the same way any OAuth provider treats a client secret — anyone who has it can mint tokens as your app). An extension's code — background script, content script, or otherwise — ships to every installer and can be read out of the packaged `.zip`/`.xpi` or inspected at runtime; there is no execution environment inside a pure client-side extension that can hold a secret confidentially. The secret must live on a server the extension calls into, which is exactly the backend this repo has no appetite to stand up. This is the standard "confidential client" vs "public client" distinction, and the web application flow is a confidential-client flow regardless of PKCE (see §3).

---

## 3. PKCE — supported, but does not remove the client-secret requirement

Primary source: same page, [Authorizing OAuth apps — Web application flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#web-application-flow), parameter tables for `/login/oauth/authorize` and `/login/oauth/access_token`.

GitHub does support PKCE parameters on the web application flow: `code_challenge` / `code_challenge_method` on the authorize request, and `code_verifier` on the token exchange, each documented as *"Used to secure the authentication flow with PKCE (Proof Key for Code Exchange)"*, each **required if the paired parameter was sent**, and `code_challenge_method` must be `S256` (`plain` is not accepted).

The important gap: in the token-exchange parameter table, `client_secret` is listed as unconditionally **Required** — it is not listed as "Required unless using PKCE" the way some other OAuth providers (Google, for instance) treat PKCE as a substitute for a secret for public clients. GitHub's PKCE support adds protection against authorization-code interception on top of the confidential-client flow; it does not turn the web application flow into a public-client flow the way PKCE does elsewhere. So: **PKCE on GitHub's web application flow does not help a secretless extension** — a server still has to hold `client_secret` to complete the exchange either way. This is the "common gap vs. other OAuth providers" called out in the research brief, confirmed directly from GitHub's own parameter tables rather than inferred.

(GitHub Apps have a separate "user access token" flow that also documents the same `code_challenge`/`code_verifier` parameters — see [Generating a user access token for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) — and the same unconditional `client_secret: Required` applies there too for its web-flow variant. Device flow, for both App types, is the one path that never asks for a client secret at all.)

---

## 4. GitHub Apps vs OAuth Apps

Primary sources: [Differences between GitHub Apps and OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps) and [Generating a user access token for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

**Two different token types from a GitHub App:**
- *Installation access tokens* — identify the app itself (e.g. acts as `@app-name[bot]`), expire after **1 hour**, no refresh — meant for server-to-server automation, not "act as this human user," so not relevant here.
- *User access tokens* (user-to-server) — identify the authenticated human, obtained via the same web application flow or device flow described above.

**Expiry/refresh:** User access tokens default to expiring after **8 hours**, with a refresh token valid for **6 months without use**, confirmed via the `expires_in: 28800` / refresh-token `15897600`-second values in the docs. An org can configure **non-expiring** user tokens, but GitHub's own doc says *"GitHub strongly encourages you to use user access tokens that expire,"* and — notably — *"Starting January 5, 2027, newly registered GitHub Apps and OAuth apps on GitHub.com will only support expiring user access tokens."* Any newly-registered app for this repo would be built after that date (today is 2026-12-09, so this cutoff is roughly a month away) and would get expiring tokens only, which is actually the better outcome for this use case.

**OAuth App user access tokens**, by contrast, expire after 8 hours by default **without an org-level non-expiring option documented the same way** — OAuth Apps are the older, less fine-grained surface.

**Fine-grained permissions:** the differences page states plainly: *"OAuth apps can't use granular permissions,"* relying instead on broad classic-token-style scopes such as `repo` (full read/write to every reachable repo — the exact problem this repo's README already warns about for classic PATs). GitHub Apps, by contrast, support "targeted permissions that allow them to request access only to what they need" (e.g. read-only Pull requests, independent of Issues or Projects access) — i.e. the same granularity the repo already prefers via fine-grained PATs, but issued through an OAuth-style flow instead of the user hand-picking checkboxes on a PAT creation page.

**Installation vs authorization are two separate steps.** Per the GitHub App doc: if an app is installed on an organization, generating a user access token for *other* users in that org still requires the web application flow or device flow separately — installation and per-user authorization are not automatically the same event, unless the app's settings have **"Request user authorization (OAuth) during installation"** turned on, which chains them into one flow. Also, a user-to-server token can only reach repos reachable by **both** the user and the app's installation — *"if an app is granted access to repository A and B, and the user can access repository B and C, the user access token can access repository B but not A or C."* For a team-PR dashboard reading org repos, this means whoever is an org owner needs to install the GitHub App on the right repos at least once — a small one-time admin step, comparable to (and arguably simpler than) the fine-grained PAT's existing "org may need to approve the token" step already documented in this repo's README.

**Net:** a GitHub App using device flow gets you expiring, refreshable, scope-granular, client-secret-free tokens — the best combination found in this research — at the cost of the repo maintainer registering one GitHub App (one-time, free, no running infrastructure) and org owners doing a one-time "install the app" step comparable to what fine-grained PATs already ask for.

---

## 5. MDN WebExtensions `identity` API (Firefox)

Primary sources: [`identity` (WebExtensions API, MDN)](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity) and [`identity.launchWebAuthFlow()`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity/launchWebAuthFlow).

MDN's overview page states this API is *"based on Chromium's `chrome.identity` API"* and documents two methods: `identity.getRedirectURL()` and `identity.launchWebAuthFlow()`, gated behind the `"identity"` permission in `manifest.json`. The page documents real version-gated behavior changes in prose: **Firefox 75+** requires using the redirect URL returned by `getRedirectURL()`, and **Firefox 86+** additionally permits loopback-address redirect URIs in the form `http://127.0.0.1/mozoauth2/[subdomain]`.

Caveat on this research: MDN's interactive browser-compatibility table on this page is rendered client-side (JavaScript), so it could not be scraped verbatim through this research's fetch tooling — only the prose on the page was directly quotable. Independent of the exact "supported since" version number, the two version-gated behavior notes above (from Firefox 75 and 86) are themselves proof the API has been present and evolving in Firefox since well before the versions this repo already requires — `manifest.json`'s `browser_specific_settings.gecko.strict_min_version` is `142.0` — so `identity.launchWebAuthFlow` is safely available for Developer Powertab's actual supported Firefox floor. `launchWebAuthFlow` is a standard, cross-browser-shimmed WebExtensions API, not a Chrome-only feature needing `lib/browser-shim.js` to fake.

---

## 6. Chrome `chrome.identity` — `launchWebAuthFlow` vs `getAuthToken`

Primary source: [`chrome.identity` (Chrome for Developers)](https://developer.chrome.com/docs/extensions/reference/api/identity).

**`getAuthToken` is Google-only.** Chrome's own doc describes it as a method that "gets an OAuth2 access token using the client ID and scopes specified in the `oauth2` section of manifest.json" — that manifest section is specifically for a Google Cloud/Google Identity OAuth client ID. There is no provider parameter; it is wired to Google's OAuth endpoints only. **It cannot be pointed at GitHub.**

**`launchWebAuthFlow` is the general-purpose one.** Chrome's doc says this explicitly: *"This method enables auth flows with non-Google identity providers by launching a web view and navigating it to the first URL in the provider's auth flow."* The extension provides a start URL (GitHub's authorize or device page), Chrome shows it in a web view, and the final redirect — to a `https://<app-id>.chromiumapp.org/*` URL Chrome owns — is captured and returned to the extension. This is the API this repo would use on Chrome/Edge for either the web application flow (if a server existed) or to simply open the device-flow verification page in a controlled, extension-owned window.

For Developer Powertab specifically, since device flow's user interaction is just "go look at github.com/login/device and type a code" — a plain `window.open`/new tab works just as well as `launchWebAuthFlow`, and avoids `launchWebAuthFlow`'s "close the webview when a `chromiumapp.org` redirect appears" plumbing. `launchWebAuthFlow`/`identity` permission becomes more valuable if this repo ever adopts the authorization-code web flow (e.g. bundled into a GitHub App's "OAuth during installation"), since that flow depends on capturing a redirect URL.

---

## 7. `storage.session` vs `storage.local`

Primary sources: [`storage.session` (MDN WebExtensions API)](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session), [Firefox 115 for developers release notes](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/115), and [`chrome.storage` (Chrome for Developers)](https://developer.chrome.com/docs/extensions/reference/api/storage).

MDN states plainly: `storage.session` *"holds data in memory while an extension is loaded"* and is *"stored in-memory and will not be persisted to disk."* It is cleared when the extension is disabled, reloaded, updated, **or when the browser restarts**. Quota is 10 MB, via `storage.session.QUOTA_BYTES`. By default it is **not** exposed to content scripts (can be changed with `setAccessLevel()`), which doesn't matter much here since this repo has no content scripts.

**Firefox support is recent but comfortably within this repo's floor.** The Firefox 115 developer release notes (dated 2023-07-04) say: *"Support has been added for `storage.session`, which provides the ability to store data in memory for the duration of the browser session (Firefox bug 1823713)."* This repo's manifest already requires Firefox `142.0+`, so `storage.session` is safely available.

**Chrome:** per Chrome's own `chrome.storage` doc, the session area is MV3-oriented (explicitly recommended "for service workers," though this repo has no service worker/background script — it would be used from the options/newtab pages instead) and the quota history is documented as *"10 MB (1 MB in Chrome 111 and earlier)"*, i.e. the limit itself changed over time.

**What this buys, and what it doesn't:** `storage.session` removes the "sits on disk indefinitely, readable by anything with filesystem access to the browser profile — including after the browser is closed" exposure that `storage.local` has today, because nothing is written to disk at all. What it does **not** do is make the credential more secure while the browser is actually open and running — a token in `storage.session` is exactly as readable in-memory to anything that can reach the extension's storage API as a token in `storage.local` is. And it reintroduces a real UX cost: the user has to re-authenticate every time the browser fully restarts, not just every time they reinstall or reconfigure the extension — a tradeoff this repo would be choosing deliberately, not getting for free.

---

## 8. Being honest about what each option actually fixes

Two separable problems are in play, and it's worth naming them precisely because they get conflated:

- **Problem A — UX pain of hand-creating a PAT.** Today the user must read README.md's multi-step instructions (navigate to Developer settings → Fine-grained tokens → pick resource owner → pick repo access → check exactly the right permission boxes → set an expiration → possibly wait for org approval → copy a 40+ character secret → paste it into Settings). This is the "6 scopes checked" pain the repo owner wants gone.
- **Problem B — the resulting credential sits as long-lived plaintext at rest.** `lib/settings.js` round-trips through `browser.storage.local`, which [PRIVACY.md](../../PRIVACY.md) already documents is unencrypted on disk, mitigated today only by advising a short-lived, narrowly-scoped token.

**Device flow (and GitHub App user-to-server tokens generally) solves Problem A convincingly** — no more manual token creation, no scope checkboxes, just "type this 8-character code in." It also **improves** Problem B somewhat: the resulting token/refresh-token pair is shorter-lived (8-hour access token vs. up to-90-day PAT) and, with a GitHub App, more narrowly and automatically scoped than a user hand-picking checkboxes. But device flow does **not** encrypt anything or change *where* the token is stored — whatever comes back from the token exchange still has to be written into `browser.storage.local` (or `storage.session`) in plaintext, exactly like today's PAT. **Problem B is not eliminated by going secretless on the OAuth side — it is only shrunk** (shorter lifetime, narrower scope, auto-refresh instead of a 90-day manual renewal cliff).

`storage.session` is the one lever that attacks Problem B directly (removes "at rest on disk" entirely) rather than just shrinking it — at the cost of reintroducing a UX hit (re-auth every browser restart) that partially undoes the Problem A win device flow just bought.

---

## 9. WebCrypto-based encryption of the stored token

Primary source: [Web Crypto API (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API).

MDN's own warning on this API is unambiguous: *"The Web Crypto API provides a number of low-level cryptographic primitives. It's very easy to misuse them, and the pitfalls involved can be very subtle... secure key management and overall security system design are extremely hard to get right, and are generally the domain of specialist security experts... Errors in security system design and implementation can make the security of the system completely ineffective."*

Applied honestly to this repo's situation: `SubtleCrypto.encrypt()` can absolutely wrap the GitHub token in, say, AES-GCM before writing it to `browser.storage.local`. The question that matters is **where the decryption key lives**. In a backend-less extension with no server, no user-supplied passphrase, and no OS-level secret store API exposed to WebExtensions, the only realistic place to keep that key is... also in `browser.storage.local` (or derived deterministically from something equally available to anything that can already read that same storage, like the extension ID). That gives an attacker who already has read access to the extension's storage — which is the entire threat model `PRIVACY.md` is implicitly defending against, "local-machine access" — both the ciphertext and the key in the same reach. **This is security theater, not a mitigation**: it adds code and complexity without removing the thing an attacker needs. This should not be presented to the repo owner as a real option; it is flagged here only because the research brief asked for it to be evaluated and rejected explicitly rather than silently omitted. (A genuinely different key source — e.g. a user-typed passphrase re-entered each session, kept only in `storage.session` for the session and never written to disk — would be a different, real option, but it is really just "manual re-auth each session" wearing a WebCrypto costume, with all of its own UX cost and none of device flow's UX win.)

---

## 10. Fine-grained PAT scoping as a mitigation, not a replacement

Primary source: [Managing your personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).

GitHub's own comparison: fine-grained tokens are *"limited to access resources owned by a single user or organization"* and can be restricted to *"specific repositories,"* with *"specific, fine-grained permissions, which provide more control than the scopes granted to personal access tokens (classic)."* Classic tokens, by contrast, grant *"access to all repositories within the organizations that you have access to, as well as all personal repositories."* GitHub also notes organization owners *"can require approval for any fine-grained personal access tokens that can access resources in the organization"* (the approval step this repo's README already warns users about), and that fine-grained tokens are capped at 50 per user and subject to any org/enterprise-set maximum lifetime policy.

This is exactly what this repo's README already recommends today (*"Prefer a fine-grained token... Keeping it read-only and short-lived limits the damage if it leaks"*). It is a genuine, GitHub-documented blast-radius reduction — but it is a mitigation layered on top of manual PAT creation, not an alternative to it. It doesn't touch either Problem A (the user still hand-creates the token, still picks the boxes) or the "stored unencrypted" half of Problem B. The existing guidance in README.md/PRIVACY.md is already doing the right thing within the constraints of "the user pastes a PAT"; it just doesn't remove the PAT-paste step itself.

---

## Comparison and recommendation

| Option | Removes manual token creation? | Needs a server w/ client secret? | Credential at rest | Browser support | One-time setup cost for maintainer/org |
|---|---|---|---|---|---|
| **Device flow (OAuth App or GitHub App)** | Yes — type an 8-char code | No — `client_secret` explicitly not needed | Still plaintext in extension storage; shorter-lived (8h + 6mo refresh) than a 90-day PAT | Firefox & Chrome/Edge, standard `fetch` + a tab/window, no special API required | Register one OAuth App or GitHub App on GitHub (free, one-time); enable device flow in its settings |
| **Web application flow (OAuth App or GitHub App)** | Yes | **Yes** — `client_secret` is unconditionally `Required`, PKCE doesn't remove it | Same as above once obtained | Needs `identity.launchWebAuthFlow`/redirect handling | Requires standing up and hosting a token-exchange backend — the architecture change this repo has no appetite for |
| **PKCE (either flow)** | No change by itself | No change by itself — still needs `client_secret` on GitHub's web flow | No change | N/A | N/A — not a usable lever on GitHub without a server |
| **GitHub App (vs OAuth App), via device flow** | Yes, plus narrower, GitHub-managed scopes instead of hand-picked ones | No | Same as device flow row, but scopes are app-defined (smaller blast radius than classic `repo`) | Same as device flow | Register a GitHub App; org owner installs it on relevant repos once (comparable to today's fine-grained-PAT org approval step) |
| **`storage.session` instead of `storage.local`** | No | No | **Not persisted to disk at all**; gone on full browser restart | Firefox 115+, Chrome 102+/MV3 — both well within this repo's floor | None — pure code change |
| **WebCrypto encryption of the stored token** | No | No | Cosmetic only — key must live next to the ciphertext with no real secret holder available | N/A | Not recommended; adds complexity, removes nothing from the real threat model |
| **Fine-grained PAT scoping (status quo, improved)** | No | No | Still plaintext, still manual, but smaller blast radius if leaked | N/A | None beyond what README.md already documents |

**The honest bottom line:** for a backend-less extension, *some* bearer credential will always end up sitting in extension storage while the browser is running — there is no way to authenticate to GitHub's API from pure client-side code without a token or cookie living somewhere `fetch` can reach it, and WebCrypto can't manufacture a secret-holder that doesn't exist. The real, available wins are: (a) a dramatically better creation UX than today's "read a 5-step README section and paste a 40-character string," (b) a shorter-lived, narrower, auto-refreshing credential instead of a manually-renewed 90-day PAT, and (c) optionally trading persistence for a smaller exposure window via `storage.session`, at the cost of re-authenticating each browser restart.

**Concrete recommendation for this repo:** register a **GitHub App** (not an OAuth App — the granular, GitHub-managed permissions are strictly better than OAuth Apps' broad scopes, per §4) and implement **device flow** against it, entirely from extension code with no server. Concretely:
- One-time maintainer setup: register a GitHub App, request only the permissions `lib/access.js`'s `REQUIREMENTS` table already enumerates (Metadata: read, Pull requests: read, Issues: read, Projects: read), and enable device flow in its settings.
- New Settings UX: a "Connect with GitHub" button replacing the token paste box; it drives the three device-flow steps, stores the resulting access token + refresh token + expiry via `lib/settings.js` (same shape, swap `token` for `{ accessToken, refreshToken, expiresAt }`), and silently refreshes in the background (e.g. from `newtab.js` on load, or lazily in `lib/github.js`) when `expiresAt` has passed, using the refresh token — invisible to the user for up to 6 months, then one more "type a code" moment.
- Keep `storage.local` rather than switching to `storage.session` initially — the UX regression of re-authenticating on every browser restart is a bigger cost than this specific improvement is worth given the credential is already far shorter-lived and far more narrowly scoped than today's PAT; revisit `storage.session` only if a user specifically asks for zero-disk-persistence.
- Keep the classic/fine-grained PAT path available as a fallback (same way README.md already documents it as "supported, not recommended") for users who can't or won't have an org admin install a GitHub App, since that is the one real new friction this approach introduces relative to today.
- Explicitly do **not** pursue the web application flow, PKCE on its own, or WebCrypto-wrapped storage.local — the first two require the server this repo has deliberately chosen not to build, and the third adds code without removing real risk.
