import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { ROOT, validateSchema, readJson } from "./lib.mjs";
import { validateAll } from "./validate.mjs";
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
