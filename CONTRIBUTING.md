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

Plugin API v2 supports the `scrobbler`, `lyrics` and `playlist_import` capabilities for JavaScript plugins. Any exported function may be async. Throw an error to report a failure (the host logs it). `track` is JSON: `id, pluginId, title, artists[], album?, albumId?, durationMs, isrc?, artworkUrl?, explicit?`.

- `scrobbler`: `main.js` defines the globals `nowPlaying(track)` and `scrobble(track, playedAtUnix)`.
- `lyrics`: `main.js` defines the global `getLyrics(track)`, returning `{ synced?: [{ timeMs, text }], plain?: string }`, or `null`/`undefined` when there are no lyrics. `timeMs` is the line start in milliseconds (negative or non-finite entries and blank lines are dropped; lines are sorted by the host). If only `plain` is returned the lyrics are shown unsynced. Installed lyrics plugins are tried before the built-in LRCLIB provider; returning nothing or throwing falls through to the next provider. See `plugins/lrclib-lyrics` for an example.
- `playlist_import`: imports playlists from another service into local Vesper playlists. Requires `permissions.playlistWrite` (the host creates the playlists; the plugin gets no write access). `main.js` defines `listSources()` returning `[{ id, name, trackCount? }]` and `fetchPlaylist(sourceId, cursor)` returning `{ tracks: [{ id?, title, artists[], album?, durationMs?, isrc? }], next?: string }`. `cursor` is `null` on the first call; the host calls again with `next` until it is absent. Each call has the 20 s budget, so return a few pages at a time. The host matches each track against its catalog (search, ISRC and title/artist/duration scoring) and lists unmatched tracks; plugins must import metadata only and must never fetch audio. See `plugins/spotify-import`.

## Sandbox and host API

Code runs in QuickJS: no DOM, Node, `fetch` or timers. A fresh runtime per call, 32 MiB memory, 512 KiB stack, 20 s timeout. The only API is the frozen `host` object:

| API | Notes |
| --- | --- |
| `host.log(msg)` | Logs (truncated to 2000 chars). |
| `host.fetch(url, {method, headers, body})` | Synchronous; returns `{status, body}`. http(s) only; the host must be in `permissions.network`; IP literals and localhost are always refused; redirects are not followed; body capped at 2 MiB. |
| `host.getSetting(key)` | Plain setting value or `null`. |
| `host.secrets.get(key)` / `.set(key, value)` | Needs `permissions.secrets`. Per-plugin namespace. Settings of kind `secret` are stored here, so read them with `host.secrets.get`. |
| `host.oauth.getAccessToken()` | Needs `permissions.secrets` and a manifest `oauth` block. Returns the signed-in user's access token (refreshed by the host) or `null`. |
| `host.library.*`, `host.playback.control` | Permission-gated but not implemented in API v2 (they throw). |

## Permissions

Everything is denied unless declared: `network` (exact host names, or `*.example.com` for subdomains only; no `*` or IPs), `secrets`, `libraryRead`, `libraryWrite`, `playbackControl`, `playlistWrite` (host may create local playlists from the plugin's `playlist_import` results). Request the minimum; users approve permissions at install and again when an update adds some.

## OAuth sign-in

A plugin that needs a user sign-in declares an `oauth` block and a setting holding the user's own client ID. The host runs Authorization Code + PKCE (no client secret): it opens the system browser, receives the redirect on `http://127.0.0.1:<port>/callback` (one request, 5 minute timeout, `state` checked), with a paste-the-URL fallback, and stores the tokens only in the keyring.

```json
"oauth": { "authorizeUrl": "https://accounts.example.com/authorize", "tokenUrl": "https://accounts.example.com/token",
           "scopes": ["read"], "clientIdSetting": "clientId" }
```

Both URLs must be `https` on hosts listed in `permissions.network`; `permissions.secrets` is required and `clientIdSetting` must name a declared (non-secret) setting. Request the narrowest scopes. A setting named `redirectPort` (number) lets users pin the redirect port when the provider needs an exact redirect URI.

## Submitting

1. Fork, add or change `plugins/<id>/`, add tests to `scripts/test-plugins.mjs` where useful.
2. Run `node scripts/validate.mjs` and `node --test scripts/test-plugins.mjs`.
3. Open a PR. CI runs the same checks. Do not edit `index.json`; it is generated on merge.

## Versioning rules

- Semver `MAJOR.MINOR.PATCH`.
- Any change to a plugin's files requires a version bump that is higher than the previous release; released versions are immutable (a release tag `<id>-v<version>` is created once and never replaced).
- `id` must equal the directory name and never change.
