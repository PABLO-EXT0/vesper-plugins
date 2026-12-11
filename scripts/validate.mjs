#!/usr/bin/env node
// Validates every plugins/<id>/plugin.json and index.json. Exit 1 on any problem.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageBytes } from "./build-package.mjs";
import { ROOT, PLUGINS_DIR, listPluginDirs, readJson, validateSchema, compareVersions, parseSemver } from "./lib.mjs";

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
