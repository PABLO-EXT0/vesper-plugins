#!/usr/bin/env node
// Usage: node scripts/build-package.mjs [pluginId ...]   (default: all plugins)
// Writes dist/<id>-<version>.vplugin. Deterministic: sorted entries, fixed timestamps, STORE
// (no compression) so the bytes never depend on the zlib version. plugin.json is at the zip root.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGINS_DIR, DIST_DIR, listPluginDirs, readJson, packageName } from "./lib.mjs";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function walk(dir, base = "") {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/** Builds a zip from [{name, data}] with fixed DOS time 1980-01-01 00:00. */
export function zipStore(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x031e, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export function packageBytes(id) {
  const dir = path.join(PLUGINS_DIR, id);
  const files = walk(dir).map((name) => ({ name, data: fs.readFileSync(path.join(dir, name)) }));
  return zipStore(files);
}

export function buildPackage(id) {
  const manifest = readJson(path.join(PLUGINS_DIR, id, "plugin.json"));
  fs.mkdirSync(DIST_DIR, { recursive: true });
  const out = path.join(DIST_DIR, packageName(id, manifest.version));
  fs.writeFileSync(out, packageBytes(id));
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ids = process.argv.length > 2 ? process.argv.slice(2) : listPluginDirs();
  for (const id of ids) console.log(`built ${path.relative(process.cwd(), buildPackage(id))}`);
}
