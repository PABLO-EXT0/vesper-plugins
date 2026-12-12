// ListenBrainz scrobbler for Vesper (plugin API v2, QuickJS sandbox).
// Globals: nowPlaying(track), scrobble(track, playedAtUnix). Errors are thrown so the host logs them.
const ENDPOINT = "https://api.listenbrainz.org/1/submit-listens";

function trackMetadata(track) {
  if (!track || !track.title || !Array.isArray(track.artists) || track.artists.length === 0) {
    throw new Error("track needs a title and at least one artist");
  }
  const info = {
    media_player: "Vesper",
    submission_client: "Vesper ListenBrainz plugin",
    submission_client_version: "0.1.0",
    duration_ms: track.durationMs,
  };
  if (track.isrc) info.isrc = track.isrc;
  if (track.id) info.origin_url_id = String(track.id);
  if (track.artists.length > 1) info.artist_names = track.artists.slice();
  const meta = {
    artist_name: track.artists.join(", "),
    track_name: track.title,
    additional_info: info,
  };
  if (track.album) meta.release_name = track.album;
  return meta;
}

function submit(listenType, listen) {
  const token = host.secrets.get("userToken");
  if (!token) throw new Error("ListenBrainz user token is not configured");
  const res = host.fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Token " + token },
    body: JSON.stringify({ listen_type: listenType, payload: [listen] }),
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error("ListenBrainz returned HTTP " + res.status + ": " + String(res.body).slice(0, 200));
  }
}

function nowPlaying(track) {
  submit("playing_now", { track_metadata: trackMetadata(track) });
}

function scrobble(track, playedAtUnix) {
  const ts = Number(playedAtUnix);
  if (!Number.isFinite(ts) || ts <= 0) throw new Error("invalid listened_at timestamp");
  submit("single", { listened_at: Math.floor(ts), track_metadata: trackMetadata(track) });
}
