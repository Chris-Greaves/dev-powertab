# Developer Powertab (Firefox new tab)

A Firefox extension that replaces the new tab page with a dashboard showing:

- **Team PRs**: open pull requests by your configured teammates, newest first
- **My PRs**: your own open pull requests
- **Top sites**: a row of your frequent and pinned sites, the same ones Firefox's own new tab shows. This uses the `topSites` permission, which Firefox lists as access to browsing history. The data stays on your machine.

Data comes from the GitHub Search API. Results are cached, so new tabs render instantly, and they're refreshed in the background once older than the configured TTL (default 5 minutes).

## Setup

1. Create a **fine-grained** personal access token (GitHub → Settings → Developer settings → Fine-grained tokens):
   - **Resource owner:** your org
   - **Repository access:** all repositories, or only your team's
   - **Permissions:** *Pull requests: Read-only* and *Metadata: Read-only*, nothing else
   - **Expiration:** 90 days or less
   - Your org may need to approve the token before it works.
2. Load the extension (see below), open its Settings, then paste the token and your teammates' usernames.

> **Don't use a classic token.** The `repo` scope it needs for private repos grants full *write* access to every repo you can reach. The token is stored unencrypted in the extension's local storage in your Firefox profile; it isn't synced through Firefox Sync. Keeping it read-only and short-lived limits the damage if it leaks.

## Development

No build step. Plain ES modules. `web-ext` is pinned as a dev dependency, so install it once:

```sh
npm ci
npm start            # launches a fresh Firefox profile with the extension loaded
npm run lint         # validates the manifest and code
npm run build        # produces a .zip in web-ext-artifacts/
```

`npm start` uses a fresh profile, so Top sites will be empty or show only Firefox's defaults. To see your real sites, use `npm start -- --firefox-profile=<your profile name>`, or load the extension by hand in your normal profile.

Or load it by hand: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → pick `manifest.json`.

A temporary add-on is removed when Firefox restarts. To keep it installed, sign it through [addons.mozilla.org](https://addons.mozilla.org/developers/) as an *unlisted* add-on (`npx web-ext sign --channel unlisted`, which uses the pinned version).

## Layout

| File | Purpose |
| --- | --- |
| `manifest.json` | MV3 manifest; overrides the new tab page |
| `newtab.*` | Dashboard UI |
| `options.*` | Settings page |
| `lib/github.js` | GitHub API client and PR search queries |
| `lib/cache.js` | Cache with a TTL and a cross-tab refresh lock |
| `lib/settings.js` | Settings persistence |
