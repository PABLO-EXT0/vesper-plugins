// LRCLIB lyrics for Vesper (plugin API v2, QuickJS sandbox). API: https://lrclib.net
// Global: getLyrics(track) -> { synced?: [{timeMs, text}], plain?: string } | null.
const BASE = "https://lrclib.net/api/";
const HEADERS = { "User-Agent": "Vesper LRCLIB plugin/0.1.0 (https://github.com/PABLO-EXT0/vesper-plugins)" };

function query(params) {
  return params.map(([k, v]) => k + "=" + encodeURIComponent(String(v))).join("&");
}

// Parses "[mm:ss.xx]" style timestamps; returns milliseconds or null.
function parseTimestamp(tag) {
  const m = /^(\d+):(\d{1,2})(?:[.:](\d+))?$/.exec(tag.trim());
  if (!m) return null;
  const secs = Number(m[2]);
  if (secs >= 60) return null;
  const frac = m[3] ? Number((m[3] + "00").slice(0, 3)) : 0;
  return (Number(m[1]) * 60 + secs) * 1000 + frac;
}

// Parses LRC text into [{timeMs, text}] sorted by time; metadata tags and empty lines are skipped.
function parseLrc(raw) {
  const lines = [];
  for (const rawLine of String(raw).split(/\r?\n/)) {
    let rest = rawLine.trim();
    const times = [];
    while (rest.startsWith("[")) {
      const close = rest.indexOf("]");
      if (close < 0) break;
      const ms = parseTimestamp(rest.slice(1, close));
      if (ms === null) break;
      times.push(ms);
      rest = rest.slice(close + 1).trimStart();
    }
    const text = rest.trim();
    if (times.length === 0 || text === "") continue;
    for (const timeMs of times) lines.push({ timeMs, text });
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs);
}

function entryToLyrics(entry) {
  if (!entry || typeof entry !== "object") return null;
  const plain = typeof entry.plainLyrics === "string" ? entry.plainLyrics.trim() : "";
  const synced = typeof entry.syncedLyrics === "string" ? parseLrc(entry.syncedLyrics) : [];
  if (synced.length > 0) return plain ? { synced, plain } : { synced };
  return plain ? { plain } : null; // also covers empty instrumental entries
}

// Returns parsed JSON, or null on 404. Throws "rate limited" on 429 and Error on other failures.
function request(path, params) {
  const res = host.fetch(BASE + path + "?" + query(params), { headers: HEADERS });
  if (res.status === 404) return null;
  if (res.status === 429) throw new Error("LRCLIB rate limited (HTTP 429)");
  if (res.status < 200 || res.status >= 300) {
    throw new Error("LRCLIB /api/" + path + " returned HTTP " + res.status + ": " + String(res.body).slice(0, 200));
  }
  try { return JSON.parse(res.body); } catch (e) { throw new Error("invalid JSON from LRCLIB /api/" + path); }
}

function fetchExact(track, title, artist) {
  const params = [["track_name", title], ["artist_name", artist]];
  if (track.album && String(track.album).trim()) params.push(["album_name", String(track.album).trim()]);
  if (track.durationMs > 0) params.push(["duration", Math.floor(track.durationMs / 1000)]);
  return entryToLyrics(request("get", params));
}

function fetchSearch(track, title) {
  const first = Array.isArray(track.artists) && track.artists.length ? String(track.artists[0]).trim() : "";
  const entries = request("search", [["q", (title + " " + first).trim()]]);
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    const lyrics = entryToLyrics(entry);
    if (lyrics) return lyrics;
  }
  return null;
}

function getLyrics(track) {
  const title = track && track.title ? String(track.title).trim() : "";
  if (!title) return null;
  const artist = Array.isArray(track.artists) ? track.artists.join(", ").trim() : "";
  if (artist) {
    try {
      const exact = fetchExact(track, title, artist);
      if (exact) return exact;
    } catch (e) {
      if (/rate limited/.test(String(e.message))) throw e;
      host.log("exact lookup failed, falling back to search: " + e.message);
    }
  }
  return fetchSearch(track, title);
}
