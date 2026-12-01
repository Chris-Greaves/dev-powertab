# Privacy Policy

**Developer Powertab** is a browser extension that replaces your new tab page with a dashboard pulling together developer tools and services you use — currently GitHub, with more planned (e.g. Datadog, Jira). This policy explains what data the extension accesses, where it goes, and where it stays.

_Last updated: 2026-12-01_

## Summary

Developer Powertab never collects or transmits telemetry, analytics, or usage data, and never sends your data to the developer or to any third party. Every service it connects to — now or in the future — requires **you** to set it up yourself with your own credentials. Requests go directly from your browser to that service's own API. Nothing is proxied, logged, or relayed through the developer.

This is a hard design commitment, not just the current state: no telemetry will be added, and no integration will be added that routes your data anywhere other than directly between your browser and the service you configured it for.

## How every integration works

Regardless of which service is involved, the same rules apply to all of them:

- **You configure it.** Nothing connects to a service until you explicitly provide credentials (e.g. an API token) for it in Settings. No service is contacted on your behalf without that setup.
- **Requests go direct.** All API calls happen directly from your browser to that service's own endpoint, authenticated with the credentials you provided. The developer never sees, receives, or logs these requests or their responses.
- **Storage is local only.** Your credentials, configuration, and cached results are kept in your browser's local extension storage (`storage.local`) on your device. None of it is synced across devices via your browser's account sync feature, and none of it is sent anywhere except the service it belongs to.
- **No telemetry, ever.** The extension does not track usage, send crash reports, or run any analytics, regardless of which integrations are enabled.

## Currently supported services

| Service | Data accessed | Why |
| --- | --- | --- |
| GitHub | Personal access token, teammate usernames/org (entered by you); pull requests, issues, and optionally project status (fetched from the GitHub REST/GraphQL API) | Powers the Pull requests and Issues dashboard panels |

The extension also reads your browser's own **top sites** list (`topSites` permission) to show a row of your frequent/pinned sites. Browsers categorize this as access to browsing history since it reflects sites you visit often, but it is only read to render it on the new tab page — it is never transmitted anywhere.

This table will grow as new integrations (e.g. Datadog, Jira) are added, but the rules in [How every integration works](#how-every-integration-works) apply to each of them without exception.

## Data retention and control

- Cached dashboard data is refreshed automatically and replaced on each refresh; it is not retained indefinitely beyond what's needed for the configured cache TTL.
- You can clear all stored data at any time by removing the extension's credentials/settings in the Settings page, or by removing the extension from your browser, which deletes its local storage.

Tokens/credentials are stored **unencrypted** in local storage. Keeping each one scoped to read-only access and a short expiration limits the damage if your device or browser profile is compromised — see the token setup guidance in [README.md](./README.md).

## Permissions

| Permission | Purpose |
| --- | --- |
| `storage` | Store your settings and cached dashboard data locally |
| `topSites` | Show your frequent/pinned sites on the new tab page |
| `host_permissions` | Scoped to the specific services you've enabled (e.g. `https://api.github.com/*`), so the extension can talk directly to them |

## Changes to this policy

The commitments above (no telemetry, direct-only requests, local-only storage, user-configured access) are not expected to change. If a new integration is ever added, this document is updated to list it, not rewritten — and the full history is visible in this repository's commits.

## Contact

Questions about this policy or the extension's data handling can be raised via [GitHub Issues](https://github.com/Chris-Greaves/dev-powertab/issues).
