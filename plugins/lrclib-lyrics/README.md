# LRCLIB Lyrics

Fetches time-synced (LRC) and plain-text lyrics for the playing track from [LRCLIB](https://lrclib.net), a free, open lyrics database. Lyrics data and the API are provided by LRCLIB: https://lrclib.net

It first asks `/api/get` for an exact match (title, artists, album, duration) and falls back to `/api/search`. Instrumental tracks and tracks without lyrics return nothing, so Vesper moves on to the next lyrics provider.

No account or setting is needed.

Permissions: network `lrclib.net`.
