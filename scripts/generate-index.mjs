#!/usr/bin/env node
// Builds index.json from plugins/*/plugin.json plus dist/<id>-<version>.vplugin and its .sig.
// Usage: node scripts/generate-index.mjs [--allow-unsigned]   (unsigned only for local experiments)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { ROOT, PLUGINS_DIR, DIST_DIR, listPluginDirs, readJson, packageName, downloadUrl } from "./lib.mjs";

export function generateIndex({ allowUnsigned = false } = {}) {
  const plugins = [];
  // Previously published entries: reuse their signature when the package bytes are unchanged,
  // so already-released versions need no re-signing (minisign signatures are not reproducible).
  let previous = [];
  try { previous = readJson(path.join(ROOT, "index.json")).plugins ?? []; } catch { /* first run */ }
  for (const id of listPluginDirs()) {
    const dir = path.join(PLUGINS_DIR, id);
    const m = readJson(path.join(dir, "plugin.json"));
    const pkg = path.join(DIST_DIR, packageName(id, m.version));
    if (!fs.existsSync(pkg)) throw new Error(`missing package ${path.relative(ROOT, pkg)}; run build-package.mjs`);
    const sigFile = `${pkg}.sig`;
    const sha256 = crypto.createHash("sha256").update(fs.readFileSync(pkg)).digest("hex");
    let signature;
    if (fs.existsSync(sigFile)) signature = fs.readFileSync(sigFile, "utf8").trim();
    else signature = previous.find((p) => p.id === id && p.version === m.version && p.sha256 === sha256)?.signature;
    if (!signature && !allowUnsigned) throw new Error(`missing signature ${path.relative(ROOT, sigFile)}`);
    const entry = {
      id, name: m.name, version: m.version, description: m.description, author: m.author,
      capabilities: m.capabilities, permissions: m.permissions ?? {},
      ...(m.minAppVersion ? { minAppVersion: m.minAppVersion } : {}),
      downloadUrl: downloadUrl(id, m.version),
      sha256,
      ...(signature ? { signature } : {}),
    };
    const changelogFile = path.join(dir, "CHANGELOG.md");
    if (fs.existsSync(changelogFile)) entry.changelog = fs.readFileSync(changelogFile, "utf8").trim();
    plugins.push(entry);
  }
  return { plugins };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const index = generateIndex({ allowUnsigned: process.argv.includes("--allow-unsigned") });
  fs.writeFileSync(path.join(ROOT, "index.json"), JSON.stringify(index, null, 2) + "\n");
  console.log(`index.json: ${index.plugins.length} plugin(s)`);
}
