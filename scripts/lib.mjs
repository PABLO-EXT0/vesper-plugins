// Shared helpers (node stdlib only).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PLUGINS_DIR = path.join(ROOT, "plugins");
export const DIST_DIR = path.join(ROOT, "dist");
export const REPO = "PABLO-EXT0/vesper-plugins";

export const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

export function listPluginDirs() {
  if (!fs.existsSync(PLUGINS_DIR)) return [];
  return fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name).sort();
}

export const parseSemver = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
export function compareVersions(a, b) {
  const x = parseSemver(a), y = parseSemver(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

export const packageName = (id, version) => `${id}-${version}.vplugin`;
export const releaseTag = (id, version) => `${id}-v${version}`;
export const downloadUrl = (id, version) =>
  `https://github.com/${REPO}/releases/download/${releaseTag(id, version)}/${packageName(id, version)}`;

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const typeOk = (t, v) => t === "number" ? typeof v === "number" : t === typeOf(v) || (t === "number" && typeOf(v) === "integer");

/** Minimal JSON-schema subset validator: type, enum, pattern, min/maxLength, minimum/maximum,
 *  required, properties, additionalProperties:false, items, minItems, uniqueItems. */
export function validateSchema(schema, value, where = "$") {
  const errs = [];
  const err = (m) => errs.push(`${where}: ${m}`);
  if (schema.type && !typeOk(schema.type, value)) { err(`expected ${schema.type}, got ${typeOf(value)}`); return errs; }
  if (schema.enum && !schema.enum.includes(value)) err(`must be one of ${JSON.stringify(schema.enum)}`);
  if (typeof value === "string") {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) err(`does not match ${schema.pattern}`);
    if (schema.minLength != null && value.length < schema.minLength) err(`shorter than ${schema.minLength}`);
  }
  if (typeof value === "number") {
    if (schema.minimum != null && value < schema.minimum) err(`below ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) err(`above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) err(`needs at least ${schema.minItems} items`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) err("items must be unique");
    if (schema.items) value.forEach((v, i) => errs.push(...validateSchema(schema.items, v, `${where}[${i}]`)));
  }
  if (typeOf(value) === "object") {
    for (const k of schema.required ?? []) if (!(k in value)) err(`missing required "${k}"`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) errs.push(...validateSchema(props[k], v, `${where}.${k}`));
      else if (schema.additionalProperties === false) err(`unknown property "${k}"`);
    }
  }
  return errs;
}
