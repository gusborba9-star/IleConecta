import test from "node:test";
import assert from "node:assert/strict";
import { norm, parseRows, diffFingerprints, diffFunction } from "../scripts/nivelamento/core.mjs";

test("normalização ignora comentários, espaços e indentação, mas não o conteúdo", () => {
  assert.equal(norm("a  -- x\n  b"), norm("a b"));
  assert.notEqual(norm("select 1"), norm("select 2"));
});
test("lê JSON puro e o envelope do execute_sql", () => {
  const rows = [{ kind: "tabela", name: "t", h: "1" }];
  assert.deepEqual(parseRows(JSON.stringify(rows)), rows);
  const env = JSON.stringify({ result: `Below...\n<untrusted-data-abc>\n${JSON.stringify(rows)}\n</untrusted-data-abc>\nUse` });
  assert.deepEqual(parseRows(env), rows);
  assert.throws(() => parseRows("lixo"));
});
test("diferença por objeto, nunca por contagem: mesma contagem com objeto trocado diverge", () => {
  const host = [{ kind: "funcao", name: "f()", h: "a" }, { kind: "funcao", name: "g()", h: "b" }];
  const repo = [{ kind: "funcao", name: "f()", h: "a" }, { kind: "funcao", name: "g()", h: "X" }];
  const r = diffFingerprints(host, repo);
  assert.equal(r.sincronizado, false); assert.deepEqual(r.diferentes, ["funcao|g()"]); assert.equal(r.iguais, 1);
  const r2 = diffFingerprints([{ kind: "tabela", name: "a", h: "1" }], [{ kind: "tabela", name: "b", h: "1" }]);
  assert.deepEqual([r2.soHospedado, r2.soRepositorio], [["tabela|a"], ["tabela|b"]]);
});
test("divergência aceita fica registrada à parte e não reprova", () => {
  const r = diffFingerprints([{ kind: "funcao", name: "f()", h: "a" }], [{ kind: "funcao", name: "f()", h: "b" }], { "funcao|f()": "motivo" });
  assert.equal(r.sincronizado, true); assert.deepEqual(r.aceitas, ["funcao|f()"]);
});
test("funções de borda: arquivo diferente, igual e ausente", () => {
  const r = diffFunction([{ name: "x/index.ts", content: "a  b" }, { name: "x/core.js", content: "c" }, { name: "x/novo.js", content: "n" }], { "index.ts": "a b", "core.js": "d" });
  assert.deepEqual([r.iguais, r.diferentes, r.semArquivoNoRepositorio], [["index.ts"], ["core.js"], ["novo.js"]]);
});
