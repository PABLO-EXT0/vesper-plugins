# Contributing

## Writing a plugin

Create `plugins/<id>/` containing `plugin.json`, `main.js` and `README.md`. The directory name must equal the manifest `id` (letters, digits, `-`, `_`, `.`; max 64 chars; not starting with `.`).

```json
{
  "id": "my-scrobbler", "name": "My Scrobbler", "version": "0.1.0",
  "description": "...", "author": "You", "capabilities": ["scrobbler"],
  "apiVersion": 2, "entry": "main.js", "minAppVersion": "0.1.0",
  "permissions": { "network": ["api.example.com"], "secrets": true },
  "settings": [{ "key": "token", "label": "API token", "kind": "secret" }]
}
```

Plugin API v2 supports the `scrobbler` and `lyrics` capabilities for JavaScript plugins. Any exported function may be async. Throw an error to report a failure (the host logs it). `track` is JSON: `id, pluginId, title, artists[], album?, albumId?, durationMs, isrc?, artworkUrl?, explicit?`.

- `scrobbler`: `main.js` defines the globals `nowPlaying(track)` and `scrobble(track, playedAtUnix)`.
- `lyrics`: `main.js` defines the global `getLyrics(track)`, returning `{ synced?: [{ timeMs, text }], plain?: string }`, or `null`/`undefined` when there are no lyrics. `timeMs` is the line start in milliseconds (negative or non-finite entries and blank lines are dropped; lines are sorted by the host). If only `plain` is returned the lyrics are shown unsynced. Installed lyrics plugins are tried before the built-in LRCLIB provider; returning nothing or throwing falls through to the next provider. See `plugins/lrclib-lyrics` for an example.

## Sandbox and host API

Code runs in QuickJS: no DOM, Node, `fetch` or timers. A fresh runtime per call, 32 MiB memory, 512 KiB stack, 20 s timeout. The only API is the frozen `host` object:

| API | Notes |
| --- | --- |
| `host.log(msg)` | Logs (truncated to 2000 chars). |
| `host.fetch(url, {method, headers, body})` | Synchronous; returns `{status, body}`. http(s) only; the host must be in `permissions.network`; IP literals and localhost are always refused; redirects are not followed; body capped at 2 MiB. |
| `host.getSetting(key)` | Plain setting value or `null`. |
| `host.secrets.get(key)` / `.set(key, value)` | Needs `permissions.secrets`. Per-plugin namespace. Settings of kind `secret` are stored here, so read them with `host.secrets.get`. |
| `host.library.*`, `host.playback.control` | Permission-gated but not implemented in API v2 (they throw). |

## Permissions

Everything is denied unless declared: `network` (exact host names, or `*.example.com` for subdomains only; no `*` or IPs), `secrets`, `libraryRead`, `libraryWrite`, `playbackControl`. Request the minimum; users approve permissions at install and again when an update adds some.

## Submitting

1. Fork, add or change `plugins/<id>/`, add tests to `scripts/test-plugins.mjs` where useful.
2. Run `node scripts/validate.mjs` and `node --test scripts/test-plugins.mjs`.
3. Open a PR. CI runs the same checks. Do not edit `index.json`; it is generated on merge.

## Versioning rules

- Semver `MAJOR.MINOR.PATCH`.
- Any change to a plugin's files requires a version bump that is higher than the previous release; released versions are immutable (a release tag `<id>-v<version>` is created once and never replaced).
- `id` must equal the directory name and never change.
