# Spotify Playlist Import

Imports your Spotify **playlists** and **Liked Songs** into local Vesper playlists.

- **Metadata only.** Spotify does not allow streaming to third-party apps, so no audio ever comes from Spotify. For every track (title, artists, album, duration, ISRC) Vesper searches its catalog (YouTube Music by default) and adds the best match to a new local playlist. Tracks without a confident match are listed in the import summary.
- **Read-only.** Scopes: `playlist-read-private playlist-read-collaborative user-library-read`. The plugin cannot change anything on Spotify.
- Permissions: network `api.spotify.com`, `accounts.spotify.com`; secrets; `playlistWrite` (lets the host create local playlists from the import; the plugin itself gets no database access).

## Setup (once)

1. Open the [Spotify developer dashboard](https://developer.spotify.com/dashboard) and create an app. Choose **Web API**.
2. Add a **Redirect URI**: `http://127.0.0.1:8888/callback` (Spotify requires the loopback IP literal `127.0.0.1`, not `localhost`).
3. Copy the app's **Client ID** (there is no client secret in this flow; Vesper uses Authorization Code with PKCE).
4. In Vesper: Settings > Plugins > Spotify Playlist Import. Open **Import**, paste the Client ID, and set the plugin setting *Redirect port* to `8888` so it matches the URI you registered. If your Spotify app accepts any loopback port you can leave the port empty.
5. Press **Sign in**, approve in the browser, then pick the playlists to import.

If the redirect cannot reach Vesper (for example on Android), copy the full address from the browser after approving (it starts with `http://127.0.0.1`) and paste it into the dialog.

## Spotify development-mode limits

New Spotify apps start in *development mode*: only users you add under **User Management** in the dashboard can sign in, and Spotify limits dev-mode apps (number of users, and access to some playlists, e.g. only playlists you own or collaborate on). Spotify changes these limits from time to time; check the current rules in their documentation. A `403` from Spotify is reported in the dialog.

## Status

Written from the public Spotify Web API documentation and tested against mocked responses only. **It has not been verified against the live Spotify API.**

## Credits

No third-party code is used. See the repository `NOTICE`.
