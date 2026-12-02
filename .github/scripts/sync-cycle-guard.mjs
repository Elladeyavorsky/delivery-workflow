#!/usr/bin/env node
// Copia guard.mjs de la skill cycle-guard a los paquetes de hooks cycle-guard-claude, -cursor y -codex.
// APM solo despliega la carpeta `scripts/` que está junto al fichero de hooks, así que cada paquete
// lleva su copia. La fuente es `.apm/skills/cycle-guard/scripts/guard.mjs`; tests/cycle-guard.test.mjs
// falla si una copia no coincide. Uso: node .github/scripts/sync-cycle-guard.mjs [--check]
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SOURCE = join(root, ".apm/skills/cycle-guard/scripts/guard.mjs");
export const COPIES = ["claude", "cursor", "codex"].map((tool) => join(root, `cycle-guard-${tool}/.apm/hooks/scripts/guard.mjs`));

const check = process.argv.includes("--check");
const source = readFileSync(SOURCE, "utf8");
let stale = 0;
for (const copy of COPIES) {
  let current = null;
  try {
    current = readFileSync(copy, "utf8");
  } catch {
    /* falta */
  }
  if (current === source) continue;
  stale += 1;
  if (check) {
    console.error(`Desfasada: ${copy}`);
  } else {
    mkdirSync(dirname(copy), { recursive: true });
    copyFileSync(SOURCE, copy);
    console.log(`Copiada: ${copy}`);
  }
}
if (check && stale) process.exit(1);
