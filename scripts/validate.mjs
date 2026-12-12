#!/usr/bin/env node
// Validates every plugins/<id>/plugin.json and index.json. Exit 1 on any problem.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageBytes } from "./build-package.mjs";
import { ROOT, PLUGINS_DIR, listPluginDirs, readJson, validateSchema, compareVersions, parseSemver } from "./lib.mjs";

// Mirrors the host's manifest checks for the `oauth` block.
export function validateOauth(m) {
  const errs = [];
  const o = m.oauth;
  if (!m.permissions?.secrets) errs.push("oauth requires permissions.secrets=true");
  for (const k of ["authorizeUrl", "tokenUrl"]) {
    let u;
    try { u = new URL(o[k]); } catch { errs.push(`oauth.${k} is not a valid url`); continue; }
    if (u.protocol !== "https:" || u.username || u.password || u.hash) errs.push(`oauth.${k} must be a plain https url`);
    else if (!(m.permissions?.network ?? []).some((h) => h.toLowerCase() === u.hostname)) errs.push(`oauth.${k} host "${u.hostname}" must be listed in permissions.network`);
  }
  const key = o.clientIdSetting ?? "clientId";
  if (!(m.settings ?? []).some((s) => s.key === key)) errs.push(`oauth.clientIdSetting "${key}" must name a declared setting`);
  return errs;
}

// checkPublished (PRs): a plugin whose version equals the published index.json entry must be byte-identical.
export function validateAll({ checkPublished = false } = {}) {
  const errors = [];
  const pluginSchema = readJson(path.join(ROOT, "schema/plugin.schema.json"));
  const indexSchema = readJson(path.join(ROOT, "schema/index.schema.json"));
  const manifests = new Map();
  for (const id of listPluginDirs()) {
    const dir = path.join(PLUGINS_DIR, id);
    const file = `plugins/${id}/plugin.json`;
    let m;
    try { m = readJson(path.join(dir, "plugin.json")); } catch (e) { errors.push(`${file}: ${e.message}`); continue; }
    for (const e of validateSchema(pluginSchema, m)) errors.push(`${file}: ${e}`);
    if (m.id !== id) errors.push(`${file}: id "${m.id}" must equal directory name "${id}"`);
    const entry = m.entry;
    if (typeof entry === "string") {
      if (entry.startsWith("/") || entry.includes("\\") || entry.includes(":") || entry.split("/").includes("..")) errors.push(`${file}: unsafe entry "${entry}"`);
      else if (!fs.existsSync(path.join(dir, entry))) errors.push(`${file}: entry "${entry}" does not exist`);
    }
    if (!fs.existsSync(path.join(dir, "README.md"))) errors.push(`plugins/${id}: README.md missing`);
    if (m.permissions?.network?.some((h) => h === "*" || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h === "localhost")) errors.push(`${file}: network permission must be a host name, not "*"/IP/localhost`);
    if ((m.settings ?? []).some((s) => s.kind === "secret") && !m.permissions?.secrets) errors.push(`${file}: secret setting requires permissions.secrets=true`);
    if (m.capabilities?.includes("playlist_import") && !m.permissions?.playlistWrite) errors.push(`${file}: playlist_import requires permissions.playlistWrite=true`);
    if (m.oauth) errors.push(...validateOauth(m).map((e) => `${file}: ${e}`));
    manifests.set(id, m);
  }
  const indexPath = path.join(ROOT, "index.json");
  let index;
  try { index = readJson(indexPath); } catch (e) { errors.push(`index.json: ${e.message}`); }
  if (index) {
    for (const e of validateSchema(indexSchema, index)) errors.push(`index.json: ${e}`);
    const seen = new Set();
    for (const [i, p] of (index.plugins ?? []).entries()) {
      const at = `index.json: plugins[${i}] (${p.id})`;
      if (seen.has(p.id)) errors.push(`${at}: duplicate id`);
      seen.add(p.id);
      const m = manifests.get(p.id);
      if (!m) { errors.push(`${at}: no plugins/${p.id} directory`); continue; }
      if (parseSemver(p.version) && parseSemver(m.version) && compareVersions(p.version, m.version) > 0) errors.push(`${at}: version ${p.version} is newer than plugin.json ${m.version}`);
      if (checkPublished && m.version === p.version && p.sha256) {
        const sha = crypto.createHash("sha256").update(packageBytes(p.id)).digest("hex");
        if (sha !== p.sha256) errors.push(`${at}: content changed but version ${p.version} is already published; bump the version in plugin.json`);
      }
      if (!p.signature) errors.push(`${at}: signature missing (official registry requires signatures)`);
    }
  }
  return errors;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = validateAll({ checkPublished: process.argv.includes("--check-published") });
  if (errors.length) { console.error(errors.map((e) => `ERROR ${e}`).join("\n")); process.exit(1); }
  console.log(`OK: ${listPluginDirs().length} plugin(s), index.json valid`);
}
