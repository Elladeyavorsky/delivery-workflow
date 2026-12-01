import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DESC_INSTALL,
  DESC_UPDATE,
  MARK,
  mergeApmYaml,
  parseArgs,
  stripManagedLifecycle,
} from "../.apm/skills/setup-auto-configure-models/scripts/setup-auto-configure-models.mjs";

const CMD = "node .agents/skills/configure-models/scripts/post-apm-apply.mjs";

test("parseArgs lee la orden", () => {
  assert.deepEqual(parseArgs(["detect"]), { command: "detect", root: null });
  assert.deepEqual(parseArgs(["apply", "--root", "/x"]), { command: "apply", root: "/x" });
});

test("mergeApmYaml añade lifecycle si falta", () => {
  const base = "name: demo\nversion: 1.0.0\n";
  const out = mergeApmYaml(base, CMD);
  assert.match(out, /^lifecycle:/m);
  assert.match(out, new RegExp(DESC_INSTALL.replace(/[()]/g, "\\$&")));
  assert.match(out, new RegExp(DESC_UPDATE.replace(/[()]/g, "\\$&")));
  assert.match(out, /post-apm-apply\.mjs/);
});

test("mergeApmYaml conserva otro lifecycle", () => {
  const base = [
    "name: demo",
    "version: 1.0.0",
    "lifecycle:",
    "  post-install:",
    "    - type: command",
    '      description: "otro"',
    "      command: echo hi",
    "",
  ].join("\n");
  const out = mergeApmYaml(base, CMD);
  assert.match(out, /description: "otro"/);
  assert.match(out, new RegExp(MARK));
});

test("stripManagedLifecycle quita solo entradas gestionadas", () => {
  const base = mergeApmYaml("name: x\nversion: 1.0.0\n", CMD);
  const stripped = stripManagedLifecycle(base);
  assert.doesNotMatch(stripped, new RegExp(MARK));
  assert.doesNotMatch(stripped, /^lifecycle:/m);
});

function project() {
  const root = mkdtempSync(join(tmpdir(), "sacm-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(
    join(root, "apm.yml"),
    ["name: demo", "version: 1.0.0", ""].join("\n"),
    "utf8",
  );
  const skillDir = join(root, ".agents/skills/configure-models/scripts");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "post-apm-apply.mjs"), "// stub\n", "utf8");
  return root;
}

test("apply en disco actualiza apm.yml", async () => {
  const root = project();
  const { run } = await import(
    "../.apm/skills/setup-auto-configure-models/scripts/setup-auto-configure-models.mjs"
  );
  const out = JSON.parse(await run(["apply", "--root", root]));
  assert.equal(out.apmYml, "actualizado");
  assert.equal(out.events["post-install"].result, "igual");
});