# Developer Powertab

[![AI:W WRITE](https://img.shields.io/badge/AI-WRITE-grey?style=flat&logoSize=auto&labelColor=13171f)](https://0rwx.com)

A browser extension (Firefox, Chrome and Edge) that replaces the new tab page with a dashboard showing:

- **At a glance**: headline counts for Team PRs and My issues, with how much each has gone up or down since you last looked at a new tab (hover for how many are new and how many have gone). The new ones are marked **New** in the lists
- **Pull requests**: three tabs — **Team PRs** (open pull requests by your configured teammates, newest first; only shown if you turn on **Are you part of a team?** in Settings), **Mine** (your own open pull requests) and **Mentioned** (open pull requests that @mention you)
- **Issues**: three tabs — **Assigned to me**, **Created by me** and **Involves me**, each open GitHub issues sorted by most recently updated. If you turn on **Do you use GitHub Projects?** in Settings, each issue also shows its status from your project boards. That's fetched with GraphQL and needs the *Projects: Read-only* organisation permission on your token.
- **Top sites**: a row of your frequent and pinned sites, the same ones the browser's own new tab page shows. This uses the `topSites` permission, which browsers list as access to browsing history. The data stays on your machine.

Data comes from the GitHub Search API. Results are cached, so new tabs render instantly, and they're refreshed in the background once older than the configured TTL (default 5 minutes).

See [PRIVACY.md](./PRIVACY.md) for what data the extension accesses and where it goes.

## Setup

1. Create a **fine-grained** personal access token (GitHub → Settings → Developer settings → Fine-grained tokens):
   - **Resource owner:** your org
   - **Repository access:** all repositories, or only your team's
   - **Permissions:** *Pull requests: Read-only*, *Issues: Read-only* and *Metadata: Read-only*, nothing else
   - If you use GitHub Projects: also the organisation permission *Projects: Read-only*
   - **Expiration:** 90 days or less
   - Your org may need to approve the token before it works.
2. Load the extension (see below), open its Settings, then paste the token — and, if you're part of a team, your teammates' usernames. **Test connection** checks the token has the access your enabled features need.

> **Prefer a fine-grained token.** The token is stored unencrypted in the extension's local storage in your browser profile; it isn't synced through the browser's sync feature. Keeping it read-only and short-lived limits the damage if it leaks.

### Classic tokens (supported, not recommended)

A classic token works too, and it's handy for testing because it doesn't need org approval. But for private repos it needs the `repo` scope, which grants full *write* access to every repo you can reach. If you use one, give it a short expiry and swap to a fine-grained token for day-to-day use.

| Feature | Scope |
| --- | --- |
| PRs and issues from public repos | none |
| PRs and issues from private repos | `repo` |
| Project status badges | `read:project` |

If your org uses SAML SSO, authorise the token for it (Settings → Tokens → Configure SSO). Missing scopes don't cause errors: private-repo items or status badges just don't appear.

## Development

No build step. Plain ES modules, compatible with Firefox, Chrome and Edge via a small `browser`/`chrome` shim (`lib/browser-shim.js`).

### Firefox

`web-ext` is pinned as a dev dependency, so install it once:

```sh
npm ci
npm start            # launches a fresh Firefox profile with the extension loaded
npm run lint         # validates the manifest and code
npm run build        # produces a .zip in web-ext-artifacts/
```

`npm start` uses a fresh profile, so Top sites will be empty or show only Firefox's defaults. To see your real sites, use `npm start -- --firefox-profile=<your profile name>`, or load the extension by hand in your normal profile.

Or load it by hand: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → pick `manifest.json`.

A temporary add-on is removed when Firefox restarts. To keep it installed, sign it through [addons.mozilla.org](https://addons.mozilla.org/developers/) as an *unlisted* add-on (`npx web-ext sign --channel unlisted`, which uses the pinned version).

### Chrome / Edge

There's no equivalent CLI launcher, so load it by hand:

- Chrome: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → pick this folder
- Edge: `edge://extensions` → enable **Developer mode** → **Load unpacked** → pick this folder

The extension stays installed across restarts (no re-loading needed) until you remove it or reload it manually after a code change.

## Layout

| File | Purpose |
| --- | --- |
| `manifest.json` | MV3 manifest; overrides the new tab page. `browser_specific_settings.gecko` is Firefox-only metadata, ignored by Chrome/Edge |
| `newtab.*` | Dashboard UI |
| `options.*` | Settings page |
| `lib/browser-shim.js` | Aliases `browser` to `chrome` so the same code runs on Chromium browsers |
| `lib/github.js` | GitHub API client and PR/issue search queries |
| `lib/cache.js` | Cache with a TTL and a cross-tab refresh lock |
| `lib/settings.js` | Settings persistence |
| `lib/glance.js` | "At a glance" widgets and the "since you last looked" snapshot |
| `lib/access.js` | Token access each feature needs, and the Settings connection test |
