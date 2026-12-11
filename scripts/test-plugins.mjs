import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { ROOT, validateSchema, readJson } from "./lib.mjs";
import { validateAll } from "./validate.mjs";
import { buildPackage } from "./build-package.mjs";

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
