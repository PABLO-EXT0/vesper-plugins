import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { ROOT, validateSchema, readJson } from "./lib.mjs";
import { validateAll, validateOauth } from "./validate.mjs";
import crypto from "node:crypto";
import { buildPackage, packageBytes } from "./build-package.mjs";

const dir = path.join(ROOT, "plugins/listenbrainz-scrobbler");
const source = fs.readFileSync(path.join(dir, "main.js"), "utf8");

function load({ token = "tok", status = 200 } = {}) {
  const calls = [];
  const host = {
    log() {},
    secrets: { get: (k) => (k === "userToken" ? token : null) },
    fetch: (url, opts) => { calls.push({ url, opts }); return { status, body: "{}" }; },
  };
  const ctx = vm.createContext({ host });
  vm.runInContext(source, ctx);
  return { calls, nowPlaying: ctx.nowPlaying, scrobble: ctx.scrobble };
}

const track = { id: "t1", pluginId: "x", title: "Song", artists: ["A", "B"], album: "Album", durationMs: 123000, isrc: "USX" };

test("manifest and index validate", () => assert.deepEqual(validateAll(), []));

test("nowPlaying payload", () => {
  const p = load();
  p.nowPlaying(track);
  const { url, opts } = p.calls[0];
  assert.equal(url, "https://api.listenbrainz.org/1/submit-listens");
  assert.equal(opts.method, "POST");
  assert.equal(opts.headers.Authorization, "Token tok");
  const body = JSON.parse(opts.body);
  assert.equal(body.listen_type, "playing_now");
  assert.equal(body.payload.length, 1);
  assert.equal("listened_at" in body.payload[0], false);
  const md = body.payload[0].track_metadata;
  assert.equal(md.artist_name, "A, B");
  assert.equal(md.track_name, "Song");
  assert.equal(md.release_name, "Album");
  assert.equal(md.additional_info.duration_ms, 123000);
});

test("scrobble payload", () => {
  const p = load();
  p.scrobble(track, 1700000000);
  const body = JSON.parse(p.calls[0].opts.body);
  assert.equal(body.listen_type, "single");
  assert.equal(body.payload[0].listened_at, 1700000000);
  assert.equal(body.payload[0].track_metadata.track_name, "Song");
});

test("errors are thrown", () => {
  assert.throws(() => load({ token: null }).nowPlaying(track), /token/);
  assert.throws(() => load({ status: 401 }).scrobble(track, 1700000000), /HTTP 401/);
  assert.throws(() => load().scrobble(track, "abc"), /timestamp/);
  assert.throws(() => load().nowPlaying({ title: "x", artists: [] }), /artist/);
});

test("package has plugin.json at zip root and is deterministic", () => {
  const a = buildPackage("listenbrainz-scrobbler");
  const bytes1 = fs.readFileSync(a);
  const bytes2 = fs.readFileSync(buildPackage("listenbrainz-scrobbler"));
  assert.ok(bytes1.equals(bytes2));
  try {
    const listing = execFileSync("unzip", ["-Z1", a], { encoding: "utf8" }).split("\n").filter(Boolean);
    assert.ok(listing.includes("plugin.json"));
    assert.ok(listing.includes("main.js"));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-"));
    execFileSync("unzip", ["-q", a, "-d", tmp]);
    assert.deepEqual(readJson(path.join(tmp, "plugin.json")), readJson(path.join(dir, "plugin.json")));
  } catch (e) {
    if (e.code !== "ENOENT") throw e; // unzip not installed
  }
});

test("schema validator rejects bad manifest", () => {
  const schema = readJson(path.join(ROOT, "schema/plugin.schema.json"));
  assert.ok(validateSchema(schema, { id: "x" }).length > 0);
});

test("published version with changed content is rejected on PRs", () => {
  const indexPath = path.join(ROOT, "index.json");
  const orig = fs.readFileSync(indexPath, "utf8");
  const m = readJson(path.join(dir, "plugin.json"));
  const entry = (sha256) => ({ id: m.id, name: m.name, version: m.version, description: m.description, author: m.author, capabilities: m.capabilities, permissions: m.permissions ?? {}, downloadUrl: "https://example.com/x.vplugin", sha256, signature: "sig" });
  try {
    const good = crypto.createHash("sha256").update(packageBytes(m.id)).digest("hex");
    fs.writeFileSync(indexPath, JSON.stringify({ plugins: [entry(good)] }));
    assert.deepEqual(validateAll({ checkPublished: true }), []);
    fs.writeFileSync(indexPath, JSON.stringify({ plugins: [entry("0".repeat(64))] }));
    assert.ok(validateAll({ checkPublished: true }).some((e) => /already published/.test(e)));
    assert.ok(!validateAll().some((e) => /already published/.test(e)));
  } finally { fs.writeFileSync(indexPath, orig); }
});

// ---- lrclib-lyrics ----
const lrDir = path.join(ROOT, "plugins/lrclib-lyrics");
const lrSource = fs.readFileSync(path.join(lrDir, "main.js"), "utf8");

// routes: (url) => {status, body}; calls are recorded.
function loadLyrics(route) {
  const calls = [];
  const host = {
    log() {},
    fetch: (url, opts) => { calls.push({ url, opts }); const r = route(url); return { status: r.status, body: typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}) }; },
  };
  const ctx = vm.createContext({ host });
  vm.runInContext(lrSource, ctx);
  return { calls, getLyrics: (t) => { const r = ctx.getLyrics(t); return r == null ? r : JSON.parse(JSON.stringify(r)); } };
}

const lrTrack = { id: "t1", pluginId: "x", title: "Song", artists: ["A", "B"], album: "Album", durationMs: 123500 };

test("lrclib-lyrics manifest is a lyrics plugin limited to lrclib.net", () => {
  const m = readJson(path.join(lrDir, "plugin.json"));
  assert.deepEqual(m.capabilities, ["lyrics"]);
  assert.deepEqual(m.permissions, { network: ["lrclib.net"] });
  assert.match(fs.readFileSync(path.join(lrDir, "README.md"), "utf8"), /https:\/\/lrclib\.net/);
});

test("lrclib-lyrics returns synced lyrics from exact match", () => {
  const p = loadLyrics(() => ({ status: 200, body: {
    plainLyrics: " one\ntwo ",
    syncedLyrics: "[ar:X]\n[01:02.345]Second\n[00:12.34][02:05.50]Chorus\n[00:05.5]Intro\n[00:30]Whole\n[00:45.00]\n[00:75.00]Bad\n[00:10.00][Intro] Spoken",
  } }));
  const r = p.getLyrics(lrTrack);
  assert.deepEqual(r.synced.map((l) => [l.timeMs, l.text]), [
    [5500, "Intro"], [10000, "[Intro] Spoken"], [12340, "Chorus"], [30000, "Whole"], [62345, "Second"], [125500, "Chorus"],
  ]);
  assert.equal(r.plain, "one\ntwo");
  assert.equal(p.calls.length, 1);
  const u = new URL(p.calls[0].url);
  assert.equal(u.origin + u.pathname, "https://lrclib.net/api/get");
  assert.equal(u.searchParams.get("track_name"), "Song");
  assert.equal(u.searchParams.get("artist_name"), "A, B");
  assert.equal(u.searchParams.get("album_name"), "Album");
  assert.equal(u.searchParams.get("duration"), "123");
});

test("lrclib-lyrics plain-only, instrumental and metadata-only entries", () => {
  assert.deepEqual(loadLyrics(() => ({ status: 200, body: { plainLyrics: "la" } })).getLyrics(lrTrack), { plain: "la" });
  const none = loadLyrics((url) => url.includes("/search") ? { status: 200, body: [] } : { status: 200, body: { instrumental: true, plainLyrics: "", syncedLyrics: "" } });
  assert.equal(none.getLyrics(lrTrack), null);
  assert.deepEqual(loadLyrics(() => ({ status: 200, body: { syncedLyrics: "[ar:Only]", plainLyrics: "x" } })).getLyrics(lrTrack), { plain: "x" });
});

test("lrclib-lyrics falls back to search on 404 and on server errors", () => {
  for (const status of [404, 500]) {
    const p = loadLyrics((url) => url.includes("/api/search")
      ? { status: 200, body: [{ instrumental: true }, { plainLyrics: "found", syncedLyrics: "[00:01.00]found" }] }
      : { status });
    assert.deepEqual(p.getLyrics(lrTrack), { synced: [{ timeMs: 1000, text: "found" }], plain: "found" });
    assert.equal(p.calls.length, 2);
    const u = new URL(p.calls[1].url);
    assert.equal(u.pathname, "/api/search");
    assert.equal(u.searchParams.get("q"), "Song A");
  }
});

test("lrclib-lyrics rate limiting throws, empty title returns null, only lrclib.net is contacted", () => {
  const limited = loadLyrics(() => ({ status: 429 }));
  assert.throws(() => limited.getLyrics(lrTrack), /rate limited/);
  assert.equal(limited.calls.length, 1);
  assert.throws(() => loadLyrics((url) => url.includes("/search") ? { status: 500, body: "x" } : { status: 404 }).getLyrics(lrTrack), /HTTP 500/);
  const p = loadLyrics(() => ({ status: 404 }));
  assert.equal(p.getLyrics({ title: " ", artists: ["A"] }), null);
  assert.equal(p.calls.length, 0);
  assert.equal(p.getLyrics({ title: "T/&?", artists: [] }), null);
  for (const c of p.calls) assert.equal(new URL(c.url).hostname, "lrclib.net");
  assert.match(p.calls[0].url, /q=T%2F%26%3F$/);
});

// ---- spotify-import ----
const spDir = path.join(ROOT, "plugins/spotify-import");
const spSource = fs.readFileSync(path.join(spDir, "main.js"), "utf8");

// route(path, query) -> {status, body}; every request is recorded.
function loadSpotify(route, token = "AT") {
  const calls = [];
  const host = {
    log() {},
    oauth: { getAccessToken: () => token },
    fetch: (url, opts) => {
      calls.push({ url, opts });
      const u = new URL(url);
      const r = route(u.pathname, u.searchParams, u.origin);
      return { status: r.status ?? 200, body: typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}) };
    },
  };
  const ctx = vm.createContext({ host });
  vm.runInContext(spSource, ctx);
  const plain = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  return { calls, listSources: () => plain(ctx.listSources()), fetchPlaylist: (id, c = null) => plain(ctx.fetchPlaylist(id, c)) };
}

const sTrack = (n, extra = {}) => ({ id: "id" + n, name: "Song " + n, type: "track", duration_ms: 1000 * n, explicit: n % 2 === 0,
  artists: [{ name: "A" + n }, { name: "B" + n }], album: { name: "Album " + n }, external_ids: { isrc: "ISRC" + n }, ...extra });

test("spotify-import manifest: scopes, hosts, permissions and oauth block are minimal and valid", () => {
  const m = readJson(path.join(spDir, "plugin.json"));
  assert.deepEqual(m.capabilities, ["playlist_import"]);
  assert.deepEqual(m.permissions, { network: ["api.spotify.com", "accounts.spotify.com"], secrets: true, playlistWrite: true });
  assert.deepEqual(m.oauth.scopes, ["playlist-read-private", "playlist-read-collaborative", "user-library-read"]);
  assert.equal(m.oauth.authorizeUrl, "https://accounts.spotify.com/authorize");
  assert.equal(m.oauth.tokenUrl, "https://accounts.spotify.com/api/token");
  assert.deepEqual(validateOauth(m), []);
  assert.ok(!JSON.stringify(m).toLowerCase().includes("secret\""), "no client secret setting");
  const readme = fs.readFileSync(path.join(spDir, "README.md"), "utf8");
  assert.match(readme, /not been verified against the live Spotify API/);
  assert.match(readme, /127\.0\.0\.1/);
});

test("validator rejects playlist_import without playlistWrite and unsafe oauth blocks", () => {
  const base = readJson(path.join(spDir, "plugin.json"));
  const bad = [
    { ...base, oauth: { ...base.oauth, tokenUrl: "http://accounts.spotify.com/api/token" } },
    { ...base, oauth: { ...base.oauth, tokenUrl: "https://evil.example.com/token" } },
    { ...base, oauth: { ...base.oauth, clientIdSetting: "nope" } },
    { ...base, permissions: { ...base.permissions, secrets: false } },
  ];
  for (const m of bad) assert.ok(validateOauth(m).length > 0, JSON.stringify(m.oauth));
  const schema = readJson(path.join(ROOT, "schema/plugin.schema.json"));
  assert.deepEqual(validateSchema(schema, base), []);
  assert.ok(validateSchema(schema, { ...base, oauth: { ...base.oauth, scopes: [] } }).length > 0);
  assert.ok(validateSchema(schema, { ...base, oauth: { ...base.oauth, scopes: ["a b"] } }).length > 0);
  assert.ok(validateSchema(schema, { ...base, oauth: { ...base.oauth, authorizeUrl: "http://x" } }).length > 0);
});

test("spotify-import lists Liked Songs first, then playlists across pages", () => {
  const p = loadSpotify((pth, q) => {
    if (pth === "/v1/me/tracks") return { body: { total: 42, items: [] } };
    if (pth === "/v1/me/playlists") {
      return q.get("offset") === "0"
        ? { body: { items: [{ id: "pl1", name: "Road", tracks: { total: 7 } }, { id: "bad id!", name: "x" }], next: "more" } }
        : { body: { items: [{ id: "pl2", name: "Gym", items: { total: 3 } }], next: null } };
    }
    return { status: 404 };
  });
  assert.deepEqual(p.listSources(), [
    { id: "liked", name: "Liked Songs", trackCount: 42 },
    { id: "pl1", name: "Road", trackCount: 7 },
    { id: "pl2", name: "Gym", trackCount: 3 },
  ]);
  for (const c of p.calls) {
    assert.equal(new URL(c.url).origin, "https://api.spotify.com");
    assert.equal(c.opts.headers.Authorization, "Bearer AT");
  }
});

test("spotify-import maps liked tracks, skips local files and episodes, and paginates with a cursor", () => {
  const item = (t) => ({ track: t });
  const p = loadSpotify((pth, q) => {
    assert.equal(pth, "/v1/me/tracks");
    const off = Number(q.get("offset"));
    const last = off >= 50 * 5;
    return { body: { items: off === 0
      ? [item(sTrack(1)), item(sTrack(2, { is_local: true })), item(sTrack(3, { type: "episode" })), { track: null }, item(sTrack(4))]
      : [item(sTrack(5))], next: last ? null : "n" } };
  });
  const first = p.fetchPlaylist("liked", null);
  // 4 pages per call: page 0 maps id1 and id4 (local file, episode and null skipped), pages 1-3 map id5 each
  assert.deepEqual(first.tracks[0], { id: "id1", title: "Song 1", artists: ["A1", "B1"], album: "Album 1", durationMs: 1000, isrc: "ISRC1", explicit: false });
  assert.equal(first.tracks.map((t) => t.id).join(), "id1,id4,id5,id5,id5");
  assert.equal(first.next, "200");
  assert.equal(p.calls.length, 4);
  const second = p.fetchPlaylist("liked", first.next);
  assert.equal(second.next, undefined);
  assert.equal(new URL(p.calls[4].url).searchParams.get("offset"), "200");
});

test("spotify-import playlist items: falls back to /items on 404 and reads item.item", () => {
  const p = loadSpotify((pth) => pth.endsWith("/tracks") ? { status: 404 } : { body: { items: [{ item: sTrack(7) }], next: null } });
  const r = p.fetchPlaylist("pl1");
  assert.equal(r.tracks[0].title, "Song 7");
  assert.deepEqual(p.calls.map((c) => new URL(c.url).pathname), ["/v1/playlists/pl1/tracks", "/v1/playlists/pl1/items"]);
});

test("spotify-import errors: not signed in, 401, 403, 429, bad ids and cursors, no other hosts", () => {
  assert.throws(() => loadSpotify(() => ({}), null).listSources(), /Not signed in/);
  assert.throws(() => loadSpotify(() => ({ status: 401 })).listSources(), /sign in again/);
  assert.throws(() => loadSpotify(() => ({ status: 403 })).fetchPlaylist("liked"), /User Management/);
  assert.throws(() => loadSpotify(() => ({ status: 429 })).fetchPlaylist("liked"), /rate limit/);
  assert.throws(() => loadSpotify(() => ({ status: 500 })).fetchPlaylist("liked"), /HTTP 500/);
  assert.throws(() => loadSpotify(() => ({ body: "<html>" })).fetchPlaylist("liked"), /invalid JSON/);
  const p = loadSpotify(() => ({ body: { items: [] } }));
  assert.throws(() => p.fetchPlaylist("../me", null), /invalid source id/);
  assert.throws(() => p.fetchPlaylist("liked", "abc"), /invalid cursor/);
  assert.throws(() => p.fetchPlaylist("liked", "-5"), /invalid cursor/);
  assert.equal(p.calls.length, 0);
});

test("spotify-import never logs or stores tokens and requests no audio endpoints", () => {
  assert.ok(!/host\.log|host\.secrets/.test(spSource));
  assert.ok(!/audio-features|preview_url|\/me\/player|streams?/i.test(spSource));
});
