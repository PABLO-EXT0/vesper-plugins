// Spotify playlist / Liked Songs importer for Vesper (plugin API v2, QuickJS sandbox).
// Metadata only: no audio is ever requested from Spotify. The host matches the returned tracks
// against its catalog and creates the local playlists.
// Written from the public Spotify Web API reference: https://developer.spotify.com/documentation/web-api
// Globals: listSources() -> [{id, name, trackCount?}]; fetchPlaylist(sourceId, cursor) -> {tracks, next?}.
const API = "https://api.spotify.com/v1";
const PAGE = 50;            // Spotify's maximum page size for these endpoints
const PAGES_PER_CALL = 4;   // keeps one plugin call well inside the 20 s sandbox budget
const MAX_PLAYLIST_PAGES = 10;
const LIKED = "liked";

function token() {
  const t = host.oauth.getAccessToken();
  if (!t) throw new Error("Not signed in to Spotify. Use Sign in in the import dialog.");
  return t;
}

// GET a Spotify API path; throws readable errors. `soft404` returns null on 404.
function api(path, { soft404 = false } = {}) {
  const res = host.fetch(API + path, { headers: { Authorization: "Bearer " + token(), Accept: "application/json" } });
  if (res.status === 401) throw new Error("Spotify sign-in expired; sign in again.");
  if (res.status === 403) throw new Error("Spotify refused access (HTTP 403). In development mode your account must be added under User Management in the developer dashboard, and only playlists you own or collaborate on can be read.");
  if (res.status === 429) throw new Error("Spotify rate limit reached; try again in a minute.");
  if (res.status === 404 && soft404) return null;
  if (res.status < 200 || res.status >= 300) throw new Error("Spotify returned HTTP " + res.status);
  try { return JSON.parse(res.body); } catch (e) { throw new Error("Spotify returned invalid JSON"); }
}

function totalOf(obj) {
  const n = obj && (obj.total != null ? obj.total : null);
  return typeof n === "number" && n >= 0 ? n : undefined;
}

function listSources() {
  const sources = [];
  const liked = api("/me/tracks?limit=1");
  sources.push({ id: LIKED, name: "Liked Songs", trackCount: totalOf(liked) });
  let offset = 0;
  for (let page = 0; page < MAX_PLAYLIST_PAGES; page++) {
    const r = api("/me/playlists?limit=" + PAGE + "&offset=" + offset);
    for (const p of r.items || []) {
      if (!p || !/^[A-Za-z0-9]+$/.test(String(p.id))) continue;
      // Spotify has called the track-count object `tracks`; accept `items` too.
      sources.push({ id: p.id, name: p.name || "Untitled playlist", trackCount: totalOf(p.tracks) ?? totalOf(p.items) });
    }
    if (!r.next) break;
    offset += PAGE;
  }
  return sources;
}

// Converts one Spotify track object to the host's track shape; null for local files / episodes.
function toTrack(t) {
  if (!t || t.is_local || (t.type && t.type !== "track") || !t.name) return null;
  return {
    id: t.id || "",
    title: t.name,
    artists: (t.artists || []).map((a) => a && a.name).filter(Boolean),
    album: (t.album && t.album.name) || undefined,
    durationMs: typeof t.duration_ms === "number" ? t.duration_ms : 0,
    isrc: (t.external_ids && t.external_ids.isrc) || undefined,
    explicit: typeof t.explicit === "boolean" ? t.explicit : undefined,
  };
}

function fetchPlaylist(sourceId, cursor) {
  sourceId = String(sourceId);
  if (sourceId !== LIKED && !/^[A-Za-z0-9]+$/.test(sourceId)) throw new Error("invalid source id");
  let offset = cursor == null || cursor === "" ? 0 : Number(cursor);
  if (!Number.isInteger(offset) || offset < 0) throw new Error("invalid cursor");
  const tracks = [];
  let more = true;
  for (let i = 0; i < PAGES_PER_CALL && more; i++) {
    let r;
    if (sourceId === LIKED) {
      r = api("/me/tracks?limit=" + PAGE + "&offset=" + offset);
    } else {
      const q = "?limit=" + PAGE + "&offset=" + offset;
      // `/tracks` is the documented endpoint; fall back to `/items` if Spotify removed it.
      r = api("/playlists/" + sourceId + "/tracks" + q, { soft404: true }) || api("/playlists/" + sourceId + "/items" + q);
    }
    for (const it of r.items || []) {
      const t = toTrack(it && (it.track || it.item));
      if (t) tracks.push(t);
    }
    offset += PAGE;
    more = Boolean(r.next);
  }
  return more ? { tracks, next: String(offset) } : { tracks };
}
