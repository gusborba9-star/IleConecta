// O preparador só entrega o que está na lista branca, com o conteúdo aprovado e a reversão ao lado.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLANO, preparar, roteiro } from "../scripts/promocao/preparar.mjs";
const todas = PLANO.etapas.flatMap((e) => e.migrations), arquivos = readdirSync("supabase/migrations");
test("todas as etapas saem com arquivo, hash e reversão; a 0233 está fora", () => {
  for (const e of PLANO.etapas) { const r = preparar(e.etapa); assert.deepEqual(r.passos.map((p) => p.migration), e.migrations); assert.ok(r.passos.every((p) => p.reversao.startsWith(p.migration))); }
  assert.ok(!todas.includes("0233") && PLANO.proibidas.includes("0233")); assert.equal(new Set(todas).size, 25); assert.deepEqual([...todas].sort(), Object.keys(PLANO.sha256).sort());
  assert.deepEqual(arquivos.map((f) => f.slice(0, 4)).filter((n) => n > "0230" && n !== "0233").sort(), [...todas].sort(), "migration nova precisa entrar no plano");
});
test("mesma ordem e mesmos hashes do pacote operacional", () => { const d = readFileSync("docs/governanca/PACOTE_OPERACIONAL_P2.md", "utf8"); for (const [n, h] of Object.entries(PLANO.sha256)) assert.ok(d.includes(h.slice(0, 16)), n); });
test("conteúdo diferente do aprovado, arquivo a mais, a menos, 0233 ou etapa inventada: recusa", () => {
  assert.throws(() => preparar("P4", { ler: () => Buffer.from("outro") }), /PARE: o conteúdo da 0231/); assert.throws(() => preparar("P4", { listar: (d) => [...readdirSync(d), "0231_outra.sql"] }), /há 2/); assert.throws(() => preparar("P4", { listar: () => [] }), /há 0/);
  assert.throws(() => preparar("P5", { plano: { ...PLANO, etapas: [...PLANO.etapas, { etapa: "PX", migrations: ["0233"] }] } }), /0233 é proibida/); for (const e of ["P7", "0231", "", undefined]) assert.throws(() => preparar(e), /etapa desconhecida/);
});
test("roteiro: confere antes, aplica na ordem, confere depois e diz como voltar", () => { const t = roteiro(preparar("P6")); assert.ok(t.indexOf("promocao_estado") < t.indexOf("0234_") && t.indexOf("0234_") < t.indexOf("0235_") && t.indexOf("0235_") < t.indexOf("0243_") && t.indexOf("0243_") < t.indexOf("0244_") && t.indexOf("0244_") < t.indexOf("0245_") && t.indexOf("0245_") < t.indexOf("0246_") && t.indexOf("0246_") < t.indexOf("0247_") && t.indexOf("0247_") < t.indexOf("0248_") && t.indexOf("0248_") < t.indexOf("0249_") && t.indexOf("0249_") < t.indexOf("0250_") && t.indexOf("0250_") < t.indexOf("0251_") && t.indexOf("0251_") < t.indexOf("0252_") && t.indexOf("0252_") < t.indexOf("0253_") && t.indexOf("0253_") < t.indexOf("0254_") && t.indexOf("0254_") < t.indexOf("0255_")); assert.match(t, /ordem inversa: `0255_rollback\.sql`, `0254_rollback\.sql`, `0253_rollback\.sql`, `0252_rollback\.sql`, `0251_rollback\.sql`, `0250_rollback\.sql`, `0249_rollback\.sql`, `0248_rollback\.sql`, `0247_rollback\.sql`, `0246_rollback\.sql`, `0245_rollback\.sql`, `0244_rollback\.sql`, `0243_rollback\.sql`, `0235_rollback\.sql`, `0234_rollback\.sql`/); });
test("linha de comando: monta a pasta e não conecta em nada", () => {
  const d = mkdtempSync(join(tmpdir(), "promo-")), r = spawnSync("node", ["scripts/promocao/preparar.mjs", "P4", d], { encoding: "utf8" }); assert.equal(r.status, 0, r.stdout); assert.deepEqual(readdirSync(d).sort(), ["0-promocao_estado.sql", "1-0231_casa_excluida_some_da_rede.sql", "2-0232_indicacao_limite_mensal_sem_corrida.sql", "ROTEIRO.md", "reversao"]);
  assert.equal(spawnSync("node", ["scripts/promocao/preparar.mjs", "0233"]).status, 1); assert.doesNotMatch(readFileSync("scripts/promocao/preparar.mjs", "utf8"), /fetch\(|from "pg"|https?:\/\/|spawn|exec\(/);
});
