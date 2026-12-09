// Formato fijo del encargo (TASK-03 / Escenario 5): patrón en orquestador y agentes del ciclo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL_DIR = join(root, ".apm/skills/delivery-workflow");
const SKILL = join(SKILL_DIR, "SKILL.md");
const referencesDir = join(SKILL_DIR, "references");
// La skill entera: SKILL.md y los ficheros de references/.
const readSkill = () =>
  [join(SKILL_DIR, "SKILL.md"), ...(existsSync(referencesDir) ? readdirSync(referencesDir).sort().map((f) => join(referencesDir, f)) : [])]
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
const AGENTS = join(root, ".apm/agents");

const CYCLE_AGENTS = [
  "code-developer.agent.md",
  "code-tester.agent.md",
  "concept-developer.agent.md",
  "concept-tester.agent.md",
  "legal-advisor.agent.md",
];

const ISSUE_SPEC_CYCLE_AGENTS = [
  "code-developer.agent.md",
  "code-tester.agent.md",
  "concept-developer.agent.md",
  "concept-tester.agent.md",
];

const NODE_ISSUE_SPEC = /node "\.agents\/skills\/issue-spec\/scripts\/issue-spec\.mjs"/;

const PARSE_PATTERNS = [
  String.raw`^Issue:\s+([1-9][0-9]*)\s*$`,
  String.raw`^Huella:\s+([0-9a-f]+)\s*$`,
  String.raw`^Ronda:\s+(0|[1-9]|cierre)\s*$`,
  String.raw`^Task:\s+((?:TASK-[0-9]{2}(?:\s+TASK-[0-9]{2})*)|-)\s*$`,
];

const BLOCK_KEYS = ["Issue:", "Huella:", "Ronda:", "Task:"];

test("formato_fijo_issue_huella_ronda_task", () => {
  const skill = readSkill();

  assert.match(skill, /#### Formato del encargo/);
  for (const key of BLOCK_KEYS) {
    assert.ok(skill.includes(key), `SKILL debe incluir la clave ${key}`);
  }
  for (const pattern of PARSE_PATTERNS) {
    assert.ok(skill.includes(pattern), `SKILL debe incluir el patrón de parseo ${pattern}`);
  }
  assert.ok(skill.includes("<!-- Ronda N -->"), "SKILL debe correlacionar con <!-- Ronda N -->");
  assert.ok(skill.includes("<!-- Cierre -->"), "SKILL debe correlacionar con <!-- Cierre -->");
  assert.match(
    skill,
    /No usa el nombre de la rama para correlacionar/,
    "SKILL no debe correlacionar por nombre de rama",
  );

  const agents = readdirSync(AGENTS).filter((f) => f.endsWith(".agent.md"));
  for (const file of CYCLE_AGENTS) {
    assert.ok(agents.includes(file), `falta agente del ciclo ${file}`);
    const text = readFileSync(join(AGENTS, file), "utf8");
    for (const key of BLOCK_KEYS) {
      assert.ok(text.includes(`\`${key}\``) || text.includes(key), `${file}: debe citar ${key}`);
    }
    assert.match(text, /Formato del encargo/, `${file}: debe remite a Formato del encargo`);
  }
});

test("cierre_de_bloque_documentacion_sesion_nueva_y_checklist", () => {
  const skill = readSkill();
  const agent = readFileSync(join(AGENTS, "concept-developer.agent.md"), "utf8");

  assert.ok(
    skill.includes("El encargo de documentación final del cierre (paso 3.1) es la excepción: se abre siempre en sesión nueva"),
    "SKILL: el encargo de cierre se abre en sesión nueva",
  );
  assert.ok(
    skill.includes("`concept-developer` **en sesión nueva**, una sola vez, con el encargo de cierre"),
    "SKILL: concept-developer en sesión nueva para el cierre",
  );
  assert.ok(
    skill.includes("Cruza las entradas de la tabla `## Documentos` de `AGENTS.md`"),
    "SKILL: checklist de cruce de la tabla de documentos",
  );
  assert.ok(
    skill.includes("incluyendo `docs/security.md` y `docs/system-card.md` si figuran"),
    "SKILL: no olvidar security.md y system-card.md",
  );
  assert.ok(
    skill.includes("reporta qué ficheros comprobó, cambió o dejó igual y por qué"),
    "SKILL: el reporte lista comprobados, cambiados y sin cambios con motivo",
  );
  assert.ok(skill.includes("**Cierre del bloque:** No gasta ronda."), "SKILL: la literal del cierre sigue intacta");

  assert.ok(
    agent.includes("este encargo llega siempre en sesión nueva, aunque el orquestador pueda continuarte"),
    "concept-developer: el encargo de cierre llega en sesión nueva",
  );
  assert.ok(
    agent.includes("Cruza las entradas de la tabla `## Documentos` de `AGENTS.md`"),
    "concept-developer: checklist de cruce de la tabla de documentos",
  );
  assert.ok(
    agent.includes("incluye `docs/security.md` y `docs/system-card.md` si figuran"),
    "concept-developer: no dejar sin revisar security.md y system-card.md",
  );
  assert.ok(
    agent.includes("qué ficheros comprobó, cambió o dejó igual y por qué") ||
      agent.includes("los ficheros de documentación comprobados, los que has cambiado y los que has dejado igual con su motivo"),
    "concept-developer: el reporte lista comprobados, cambiados y sin cambios con motivo",
  );
});

// Protege el cierre frente a lecturas masivas y comprobaciones repetidas.
test("cierre_lee_solo_fragmentos", () => {
  const skill = readFileSync(SKILL, "utf8");
  const conceptDev = readFileSync(join(AGENTS, "concept-developer.agent.md"), "utf8");
  const conceptTest = readFileSync(join(AGENTS, "concept-tester.agent.md"), "utf8");
  const close = skill.split("3. **Cierre del bloque:**")[1].split("4. **Consultas legales:**")[0];

  for (const [name, text] of [["orquestador", close], ["concept-developer", conceptDev], ["concept-tester", conceptTest]]) {
    assert.match(text, /`grep -n`/, `${name}: localiza líneas sin volcar documentos`);
    assert.match(text, /`read`[^\n]*`offset`[^\n]*`limit`/, `${name}: lee rangos acotados`);
    assert.match(text, /No vuelques?[^\n]*`cat`[^\n]*`find`[^\n]*`git show`|prohíbe volcar[^\n]*`cat`[^\n]*`find`[^\n]*`git show`/i, `${name}: prohíbe volcados completos`);
  }
  assert.doesNotMatch(close, /(?:^|[.!?]\s+)(?:Usa|Ejecuta|Lanza|Lee con)\s+`?(?:cat|find|git show)\b/im);
  assert.doesNotMatch(close, /for\s+\w+\s+in\s+[^\n]*\bcat\s+-n\b/i);
  assert.match(close, /No pide tocar `docs\/ARCHITECTURE\.md` ni `docs\/CONSTITUTION\.md` salvo una decisión estable/);
});

test("cierre_limita_llamadas", () => {
  const skill = readFileSync(SKILL, "utf8");
  const flows = readFileSync(join(referencesDir, "flows.md"), "utf8");
  const close = skill.split("3. **Cierre del bloque:**")[1].split("4. **Consultas legales:**")[0];

  assert.match(close, /`concept-developer` \*\*en sesión nueva\*\*, una sola vez/);
  assert.match(close, /`concept-developer` \*\*una sola vez más en este cierre\*\*/);
  assert.match(close, /el encargo de corrección reúne las dos listas/);
  assert.match(close, /No lances otra llamada por riesgo, por redacción/);
  assert.match(flows, /única llamada de corrección de observaciones/);
  assert.match(
    close,
    /Un cierre lanza como mucho dos `concept-developer` \(el encargo de cierre del paso 3\.1 y la única corrección del paso 3\.5\) y dos `concept-tester`/,
  );
  assert.match(close, /El `concept-developer` del paso 3\.7 cuenta como la primera llamada del cierre siguiente, no como una extra/);
});

const closeStep7 = () => {
  const skill = readFileSync(SKILL, "utf8");
  const close = skill.split("3. **Cierre del bloque:**")[1].split("4. **Consultas legales:**")[0];
  return close.split("\n   7. ")[1];
};

test("cierre_fallo_de_documentacion_se_corrige_en_3_7", () => {
  const step7 = closeStep7();
  const conceptDev = readFileSync(join(AGENTS, "concept-developer.agent.md"), "utf8");
  const failed = conceptDev.split("**Comprobación fallida:**")[1].split("\n   - **")[0];

  assert.match(step7, /Si todas piden cambiar solo documentación, la spec o el plan, ese `concept-developer` las corrige en esa misma llamada y no añade task/);
  assert.match(step7, /el cierre siguiente lanza solo `concept-tester`, sobre los ficheros y secciones que esa llamada cambió/);
  assert.match(step7, /sin otro `concept-developer` por esas comprobaciones/);
  assert.match(step7, /Tras una corrección hecha en la llamada, la ronda siguiente es solo el cierre nuevo: no lanza `code-developer` ni `code-tester`, y gasta ronda/);
  assert.match(step7, /- \*\*Contexto:\*\* Antes de lanzar `concept-developer`, resume en pocas líneas la huella, las tasks pendientes, las comprobaciones fallidas, las observaciones anotadas, las respuestas legales y el primer `CL-NN` libre/);
  const step2 = readFileSync(SKILL, "utf8").split("3. **Cierre del bloque:**")[1].split("\n   2. ")[1].split("\n")[0];
  assert.match(step2, /que revisa el bloque entero; tras una corrección hecha en la llamada del paso 3\.7, solo los ficheros y secciones que esa llamada cambió\./);
  assert.match(failed, /Si el encargo viene del cierre del bloque \(paso 3\.7\) y todas las comprobaciones fallidas piden cambiar solo documentación, la spec o el plan, corrígelas en esta misma llamada, sin añadir task/);
  assert.match(failed, /lista los ficheros y secciones que cambias para que el cierre siguiente los revise/);
});

test("cierre_fallo_de_codigo_sigue_con_task", () => {
  const step7 = closeStep7();
  const conceptDev = readFileSync(join(AGENTS, "concept-developer.agent.md"), "utf8");
  const failed = conceptDev.split("**Comprobación fallida:**")[1].split("\n   - **")[0];

  assert.match(step7, /Si alguna pide cambiar código o tests, también si se mezclan con documentación, añade la task de `code-developer` y la ronda siguiente la implementa/);
  assert.match(failed, /Si alguna pide cambiar código o tests, también si se mezclan con documentación, añade la task de `code-developer` como arriba/);
  assert.match(failed, /es de `code-developer` si cambia código y tuya si solo cambia documentación/);
  assert.match(failed, /Con comprobaciones fallidas de una ronda de código no cambia/);
});

const REPORT_AGENTS = ["code-developer", "code-tester", "concept-developer", "concept-tester"];
const formatting = (agent) => {
  const text = readFileSync(join(AGENTS, `${agent}.agent.md`), "utf8");
  return text.split("4. **Formateo:**")[1].split("\n\n## ")[0];
};

test("agentes_del_ciclo_devuelven_cinco_lineas_y_reporte", () => {
  for (const agent of REPORT_AGENTS) {
    const f = formatting(agent);
    assert.match(f, /reporte completo en el fichero de la línea `Reporte:` del encargo, fuera del repositorio/, agent);
    assert.match(f, /como mucho 5 líneas/, agent);
    assert.match(f, /recuento de tus listas en una línea/, agent);
    assert.match(f, /la ruta del fichero de reporte/, agent);
    assert.match(f, /citan `fichero:línea`/, agent);
    assert.match(f, /el chat da solo el recuento y el fichero los lleva todos, uno por línea/, agent);
  }
  assert.match(formatting("code-developer"), /resultado de linter, formateador y fronteras/);
  assert.match(formatting("code-developer"), /documentación ha quedado desfasada con su motivo/);
  assert.match(formatting("code-tester"), /los tests escritos, las comprobaciones que han fallado y la «documentación desfasada» con su motivo/);
  const cd = formatting("concept-developer");
  assert.match(cd, /5\) la huella, solo si publicaste un comentario de revisión/);
  assert.match(cd, /los ficheros de documentación comprobados, los que has cambiado y los que has dejado igual con su motivo, los huecos y las «Consultas legales»/);
  const ct = formatting("concept-tester");
  assert.match(ct, /«Observaciones de documentación» y las «Observaciones de redacción» en dos listas separadas/);
  assert.match(ct, /`CL-NN`/);
  const ctText = readFileSync(join(AGENTS, "concept-tester.agent.md"), "utf8");
  assert.match(ctText, /no edita el repositorio ni la issue/);
  assert.match(ctText, /El único fichero que escribe es su reporte, en la ruta de `Reporte:` del encargo/);
});

test("agentes_del_ciclo_sin_reporte_devuelven_todo", () => {
  for (const agent of REPORT_AGENTS) {
    assert.match(
      formatting(agent),
      /Si el encargo no trae `Reporte:` o no puedes escribir el fichero, devuelve el reporte completo en el chat y di por qué/,
      agent,
    );
  }
});

test("orquestador_no_repite_suite", () => {
  const skill = readFileSync(SKILL, "utf8");
  const flows = readFileSync(join(referencesDir, "flows.md"), "utf8");

  assert.match(skill, /El orquestador informa de las comprobaciones del `code-tester`; no vuelve a ejecutar la suite, tests ni linters después del commit final/);
  assert.doesNotMatch(`${skill}\n${flows}`, /\b(?:node --test|pnpm (?:run )?test|npm (?:run )?test|pytest|ruff (?:check|format)|lint-imports)\b/i);
});

test("reduccion_de_tokens_prioridades_1_a_5_1", () => {
  const skill = readFileSync(SKILL, "utf8");
  const flows = readFileSync(join(root, ".apm/skills/delivery-workflow/references/flows.md"), "utf8");
  const conceptDev = readFileSync(join(AGENTS, "concept-developer.agent.md"), "utf8");
  const conceptTest = readFileSync(join(AGENTS, "concept-tester.agent.md"), "utf8");
  const codeDev = readFileSync(join(AGENTS, "code-developer.agent.md"), "utf8");
  const codeTest = readFileSync(join(AGENTS, "code-tester.agent.md"), "utf8");

  // Prioridad 1: lectura filtrada por ronda en code-developer y code-tester
  assert.match(skill, /`code-developer`: `read N --section spec,plan --task <su task> --round <su ronda>`/);
  assert.match(skill, /`code-tester`: `read N --section spec,plan --round <su ronda> --audience tests`/);
  assert.match(skill, /TASK-01, solo `read N --task TASK-01`/);
  assert.match(codeDev, /\.agents\/skills\/issue-spec\/scripts\/issue-spec\.mjs" read N --section spec,plan --task TASK-NN --round R/);
  assert.match(codeTest, /\.agents\/skills\/issue-spec\/scripts\/issue-spec\.mjs" read N --task TASK-01/);
  assert.match(codeTest, /\.agents\/skills\/issue-spec\/scripts\/issue-spec\.mjs" read N --section spec,plan --round R --audience tests/);

  // Prioridad 2: agrupación de tasks en rondas cohesivas por capa (objetivo 2-5 rondas)
  assert.match(conceptDev, /2 a 5 rondas de código por issue/);
  assert.match(conceptDev, /### Ronda N/);

  // Prioridad 3: prohibición de lectura pesada en el orquestador y uso de status / close-round
  assert.match(skill, /No leas `docs\/ARCHITECTURE\.md`, ficheros de código fuente del proyecto ni las secciones `## Spec` y `## Plan` completas desde el orquestador/);
  assert.match(skill, /issue-spec status N/);
  assert.match(skill, /issue-spec close-round N/);

  // Prioridad 4: adelgazamiento de delivery-workflow/SKILL.md con references/flows.md
  assert.match(skill, /references\/flows\.md/);
  assert.match(flows, /## Simple mode/);
  assert.match(flows, /## Cambios pedidos/);
  assert.match(flows, /## Ciclo lite/);

  // Prioridad 5.1: herramientas dedicadas (read con offset y limit, grep, glob) y edición por lotes
  assert.match(conceptDev, /`read` con `offset` y `limit`, `grep` y `glob`/);
  assert.match(conceptDev, /agrupa las ediciones por documento/);
  assert.match(conceptTest, /`read` con `offset` y `limit`, `grep` y `glob`/);
});

test("invocacion_issue_spec_con_ruta_node_en_los_cuatro_agentes_del_ciclo", () => {
  for (const file of ISSUE_SPEC_CYCLE_AGENTS) {
    const text = readFileSync(join(AGENTS, file), "utf8");
    assert.match(text, NODE_ISSUE_SPEC, `${file}: debe invocar issue-spec con node y la ruta bajo .agents/skills`);
  }
});

test("opencode_continuar_subagent_exige_agent_y_sessionID", () => {
  const skill = readFileSync(SKILL, "utf8");
  const section = skill.split("**Qué subagente, nuevo o el mismo.**")[1]?.split("**Qué lee cada uno.**")[0] ?? "";
  assert.ok(section, "SKILL debe incluir Qué subagente, nuevo o el mismo");

  const start = section.search(/OpenCode/);
  assert.ok(start !== -1, "SKILL debe describir continuar en OpenCode");
  const opencode = section.slice(start);
  assert.match(opencode, /`subagent`/, "la instrucción de OpenCode debe nombrar la herramienta subagent");
  assert.match(opencode, /`prompt`/, "la instrucción de OpenCode cubre un prompt nuevo");
  assert.match(opencode, /`agent`/, "la instrucción de continuar en OpenCode con prompt nuevo debe nombrar agent");
  assert.match(opencode, /`sessionID`/, "la instrucción de continuar en OpenCode con prompt nuevo debe nombrar sessionID");
  assert.doesNotMatch(opencode, /subagent_type/, "la instrucción de OpenCode no usa subagent_type de Cursor");
  assert.doesNotMatch(opencode, /\bresume\b/, "la instrucción de OpenCode no usa resume de Cursor");

  for (const name of ["code-developer", "code-tester", "pr-reviewer", "pr-second-reviewer", "pr-judge"]) {
    assert.ok(section.includes(`\`${name}\``), `${name} se lanza siempre nuevo`);
  }
  assert.match(section, /siempre nuevos/, "code-developer, code-tester y revisores de PR se lanzan siempre nuevos");
});

// Limpieza del contexto y fichero de reporte: pasos 2.3, 2.4, 2.5, 3.1, 3.3 y 3.7 de «Ciclo completo».
const cycleText = () => readFileSync(SKILL, "utf8").split("#### Ciclo completo")[1] ?? "";
const roundsText = () => cycleText().split("2. **Rondas de código:**")[1]?.split("3. **Cierre del bloque:**")[0] ?? "";
const closeText = () => cycleText().split("3. **Cierre del bloque:**")[1]?.split("4. **Consultas legales:**")[0] ?? "";
// Un paso numerado de una sección: la línea que empieza por «   N. ».
const step = (section, n) => section.match(new RegExp(`^\\s+${n}\\. (.*)$`, "m"))?.[1] ?? "";
const CONSERVA_ADEMAS = ["las observaciones anotadas", "las respuestas legales", "el primer `CL-NN` libre"];

function assertCleansContext(name, text, keeps, drops) {
  assert.ok(text, `${name}: el paso existe`);
  assert.match(text, /resume en pocas líneas/i, `${name}: resume lo que conserva`);
  assert.match(text, /no vuelvas a usar/, `${name}: descarta lo que no reutiliza`);
  for (const item of ["la huella", "las tasks pendientes", ...keeps, ...CONSERVA_ADEMAS]) {
    assert.ok(text.includes(item), `${name}: conserva ${item}`);
  }
  for (const item of drops) {
    assert.ok(text.includes(item), `${name}: descarta ${item}`);
  }
  assert.doesNotMatch(text, /\/compact/, `${name}: la limpieza no depende de /compact`);
}

test("limpia_el_contexto_en_tres_momentos", () => {
  const rounds = roundsText();
  const close = closeText();

  // Momento 1: entre rondas de código.
  const s24 = step(rounds, 4);
  assert.match(s24, /Si queda una task de `code-developer` sin marcar, antes de la ronda siguiente/);
  assertCleansContext("paso 2.4", s24, [], ["los informes de `code-developer` y `code-tester`", "las salidas de comandos", "esta ronda y las anteriores"]);

  const s25 = step(rounds, 5);
  assert.match(s25, /si quedan rondas/);
  assert.match(s25, /Antes de la ronda siguiente/);
  assertCleansContext("paso 2.5", s25, ["las comprobaciones fallidas"], ["los informes", "las salidas de comandos", "esta ronda y las anteriores"]);

  // Momento 2: antes de entrar al cierre.
  const s31 = step(close, 1);
  assert.match(s31, /^Antes de lanzar el primer subagente del cierre/);
  assertCleansContext("paso 3.1", s31, ["el estado final (número de la última ronda y su veredicto)"], ["los informes", "las salidas de comandos", "las rondas de código"]);

  // Momento 3: entre la corrección fallida del paso 3.5 y el paso 3.7.
  const s37 = close.match(/^\s+- \*\*Contexto:\*\* (.*)$/m)?.[1] ?? "";
  assert.match(step(close, 7), /^Si falla y quedan rondas:$/);
  assert.match(s37, /^Antes de lanzar `concept-developer`/);
  assertCleansContext("paso 3.7", s37, ["las comprobaciones fallidas"], ["el reporte del `concept-tester` que falló", "paso 3.5", "su diff"]);
});

test("encargo_del_ciclo_trae_reporte", () => {
  const skill = readFileSync(SKILL, "utf8");
  const format = skill.split("#### Formato del encargo")[1]?.split("#### Ciclo completo")[0] ?? "";
  assert.ok(format, "SKILL debe incluir Formato del encargo");

  const para = format.split("\n").find((l) => l.includes("`Reporte: <ruta>`")) ?? "";
  assert.ok(para, "Formato del encargo pide la línea `Reporte: <ruta>`");
  for (const agent of ISSUE_SPEC_CYCLE_AGENTS.map((f) => f.replace(".agent.md", ""))) {
    assert.ok(para.includes(`\`${agent}\``), `el encargo a ${agent} trae Reporte:`);
  }
  assert.match(para, /fuera del repositorio/, "el fichero vive fuera del repositorio");
  assert.match(para, /uno por llamada/, "un fichero por llamada");
  assert.match(para, /5 líneas/, "el agente devuelve 5 líneas al chat");
  assert.match(para, /no puede escribirlo o el encargo no trae `Reporte:`, devuelve el reporte completo en el chat/, "vuelta al chat sin fichero");
  assert.match(para, /`legal-advisor`/, "el encargo de legal-advisor toma las listas del fichero");
  assert.match(para, /la ronda siguiente/, "el encargo de la ronda siguiente toma las listas del fichero");
});

function assertReadsListsFromReport(name, text, marker) {
  assert.ok(text, `${name}: el paso existe`);
  assert.ok(text.includes(marker), `${name}: construye ${marker}`);
  assert.match(text, /las 5 líneas de cada agente/, `${name}: usa las 5 líneas de cada agente`);
  for (const field of ["veredicto", "recuento de sus listas", "ruta del reporte", "huella si cambió"]) {
    assert.ok(text.includes(field), `${name}: las 5 líneas traen ${field}`);
  }
  assert.match(text, /lee el fichero de la línea `Reporte:` del encargo: las listas no caben en las 5 líneas/, `${name}: las listas salen del fichero`);
  assert.ok(
    text.includes("Si ese fichero no existe o el agente devolvió el reporte completo en el chat, las toma de su respuesta"),
    `${name}: vuelve al chat si no hay fichero`,
  );
  assert.match(text, /la línea `Tasks:`/, `${name}: conserva la línea Tasks:`);
}

test("comentario_de_ronda_lee_listas_del_fichero", () => {
  const s23 = step(roundsText(), 3);
  assertReadsListsFromReport("paso 2.3", s23, "`<!-- Ronda N -->`");
  for (const field of [
    "la task trabajada",
    "`code-developer` y `code-tester`",
    "los ficheros cambiados",
    "linter",
    "formateador",
    "fronteras",
    "la documentación desfasada con su motivo",
    "el veredicto de `code-tester`",
    "sus comprobaciones fallidas",
  ]) {
    assert.ok(s23.includes(field), `paso 2.3: conserva el campo ${field}`);
  }
});

test("comentario_de_cierre_lee_listas_del_fichero", () => {
  const s33 = step(closeText(), 3);
  assertReadsListsFromReport("paso 3.3", s33, "`<!-- Cierre -->`");
  for (const field of [
    "la ronda",
    "`concept-developer` y `concept-tester`",
    "los ficheros de documentación cambiados",
    "el veredicto con sus comprobaciones fallidas",
    "sus observaciones de documentación y de redacción en dos listas",
    "sus notas de protección de datos",
    "los ids de las consultas legales",
  ]) {
    assert.ok(s33.includes(field), `paso 3.3: conserva el campo ${field}`);
  }
});

test("instrucciones_no_citan_ids_de_la_spec", () => {
  const skill = readSkill();
  const ids = skill.match(/\b(?:RF|RNF|CB|H)-\d{2}\b/g) ?? [];
  assert.deepEqual(ids, [], "delivery-workflow no cita ids de la spec de una issue");
});

// Escenario 5: sin fichero, el orquestador toma las listas de la respuesta del agente.
test("vuelta_al_chat_del_orquestador_sin_fichero", () => {
  const skill = readFileSync(SKILL, "utf8");
  const format = skill.split("#### Formato del encargo")[1]?.split("#### Ciclo completo")[0] ?? "";
  const back = "Si ese fichero no existe o el agente devolvió el reporte completo en el chat, las toma de su respuesta";
  assert.ok(
    format.includes("si no existe o el agente devolvió el reporte completo en el chat, las toman de su respuesta"),
    "Formato del encargo: el orquestador toma las listas de la respuesta del agente",
  );
  assert.match(format, /devuelve el reporte completo en el chat/, "Formato del encargo: el agente devuelve el reporte completo sin fichero");

  for (const [name, text] of [["paso 2.3", step(roundsText(), 3)], ["paso 3.3", step(closeText(), 3)]]) {
    assert.ok(text.includes(back), `${name}: toma las listas de la respuesta del agente sin fichero`);
  }
});

// Escenario 6: cada llamada del ciclo tiene su propia ruta de reporte.
test("ruta_de_reporte_por_llamada", () => {
  const skill = readFileSync(SKILL, "utf8");
  const format = skill.split("#### Formato del encargo")[1]?.split("#### Ciclo completo")[0] ?? "";
  const para = format.split("\n").find((l) => l.includes("`Reporte: <ruta>`")) ?? "";

  assert.ok(
    para.includes("`<tmp>/delivery-<N>-r<ronda>-<paso>/<agente>.md`"),
    "la ruta incluye issue, ronda, paso y agente",
  );
  assert.match(para, /`<paso>` el número del paso de «Ciclo completo»/, "el paso identifica la llamada");
  assert.match(para, /en el cierre, la última/, "en el cierre la ronda es la última de código");
  assert.match(para, /mismo paso lanza dos veces el mismo agente con la misma ronda/, "caso de dos llamadas iguales");
  assert.match(para, /sufijo `-2`/, "la segunda ruta lleva el sufijo -2");
  assert.match(para, /`<tmp>` es el directorio temporal del sistema/, "<tmp> está definido");
  assert.match(para, /El fichero es temporal: solo sirve durante el ciclo/, "el fichero de reporte es temporal");
  assert.match(para, /delivery-\d+-r\d+-\d+\.\d+\/[\w-]+\.md/, "el ejemplo sigue la forma de la ruta");
});

// El reporte `Reporte:` es del ciclo de issue; `review-pr` y sus revisores no lo nombran en SKILL.md.
test("skill_no_nombra_reporte_para_review_pr_ni_revisores", () => {
  const skill = readFileSync(SKILL, "utf8");
  const reviewers = /review-pr|revisor|pr-reviewer|pr-second-reviewer|pr-judge/i;
  for (const line of skill.split("\n")) {
    if (line.includes("Reporte:")) {
      assert.doesNotMatch(line, reviewers, `SKILL.md: «Reporte:» no se nombra junto a review-pr ni revisores: ${line.trim().slice(0, 80)}`);
    }
  }
  assert.doesNotMatch(skill, /revisores de pull request tienen su propio/i);
});
