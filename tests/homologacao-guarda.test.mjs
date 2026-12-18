import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertHomologTarget, PROD_REF } from "../scripts/homologacao/guarda.mjs";
import { manifesto } from "../scripts/homologacao/manifesto.mjs";

const REF = "abcdefghijklmnopqrst";
const ok = { url: `https://${REF}.supabase.co`, ref: REF, confirm: `HOMOLOGACAO:${REF}` };

test("aceita só homologação com confirmação exata", () => {
  assert.equal(assertHomologTarget(ok).host, `${REF}.supabase.co`);
  assert.doesNotThrow(() => assertHomologTarget({ url: "http://127.0.0.1:54321", ref: REF, confirm: `HOMOLOGACAO:${REF}` }));
});
test("recusa produção em qualquer campo, em maiúsculas ou embutida", () => {
  for (const t of [
    { ...ok, url: `https://${PROD_REF}.supabase.co`, ref: PROD_REF, confirm: `HOMOLOGACAO:${PROD_REF}` },
    { ...ok, ref: PROD_REF.toUpperCase() },
    { ...ok, url: `https://${PROD_REF}.supabase.co` },
    { ...ok, url: `https://x.supabase.co/?p=${PROD_REF}` },
  ]) assert.throws(() => assertHomologTarget(t), /PRODUÇÃO/);
});
test("recusa confirmação ausente/errada, host que não bate com o ref e entradas inválidas", () => {
  assert.throws(() => assertHomologTarget({ ...ok, confirm: undefined }), /confirmação/);
  assert.throws(() => assertHomologTarget({ ...ok, confirm: "HOMOLOGACAO:outro" }), /confirmação/);
  assert.throws(() => assertHomologTarget({ ...ok, url: "https://zzzzzzzzzzzzzzzzzzzz.supabase.co" }), /host/);
  assert.throws(() => assertHomologTarget({ ...ok, url: "https://evil.com" }), /host/);
  assert.throws(() => assertHomologTarget({ ...ok, ref: "curto" }), /ref/);
  assert.throws(() => assertHomologTarget({}), /RECUSADO/);
  assert.throws(() => assertHomologTarget(), /RECUSADO/);
});
test("manifesto: todas as migrations, ordem única e hash estável", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const a = manifesto(dir), b = manifesto(dir);
  assert.deepEqual(a, b); assert.ok(a.total >= 232);
  assert.equal(manifesto(dir, 10).total, 10);
});
test("o seed sintético não contém dado real nem e-mail válido e o repositório não referencia a produção nas ferramentas de homologação", () => {
  const seed = readFileSync(new URL("../supabase/homologacao/seed_sintetico.sql", import.meta.url), "utf8");
  const emails = seed.match(/[\w.+-]+@[\w.-]+/g) ?? [];
  assert.ok(emails.length >= 3 && emails.every((e) => e.endsWith(".invalid")), emails.join());
  assert.equal(seed.includes(PROD_REF), false);
  for (const f of ["manifesto.mjs"]) assert.equal(readFileSync(new URL(`../scripts/homologacao/${f}`, import.meta.url), "utf8").includes("fetch("), false);
});
