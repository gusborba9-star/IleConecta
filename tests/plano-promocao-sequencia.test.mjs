// A sequência de promoção 0231–0242 aparece em vários documentos; este teste impede que eles divirjam.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const D = "docs/governanca/";
const docs = ["PLANO_PROMOCAO_UNICO_0231_0237.md", "PLANO_DE_REVERSAO_E_INCIDENTES.md", "HOMOLOGACAO_API_REAL_LOCAL.md", "VALIDACAO_STRIPE_TESTE_IDEMPOTENCIA.md", "ROADMAP.md"];
const seq = (t) => t.match(/P0 merge #424.*?P11 migrations 0236\+0237\./s)?.[0];
test("sequência canônica idêntica em todos os documentos", () => {
  const all = docs.map((f) => [f, seq(readFileSync(D + f, "utf8"))]);
  for (const [f, s] of all) assert.ok(s, `${f}: sequência ausente`);
  for (const [f, s] of all) assert.equal(s, all[0][1], `${f} diverge de ${all[0][0]}`);
});
test("ordem das dependências reais na sequência", () => {
  const s = seq(readFileSync(D + docs[0], "utf8"));
  const at = (x) => s.indexOf(x);
  assert.ok(at("P1 merge #425") < at("P3 validador"), "V1 só depois do merge da #425");
  assert.ok(at("P3 validador") < at("P6 migrations 0234+0235"), "V1 antes de 0234/0235");
  assert.ok(at("P6 migrations 0234+0235") < at("P8"), "0234 antes da janela");
  assert.ok(at("P5 migrations 0238") < at("P8"), "0238 antes da janela");
  assert.ok(at("migration 0241") < at("migration 0242") && at("migration 0242") < at("publicar `payments`"), "0241 → 0242 → payments (código antigo é compatível com o banco novo; o novo exige a 0242)");
  assert.ok(at("P8") < at("P9 homologação Stripe TEST Connect"), "H2 só depois da janela");
});
test("0242 recusa aplicar sem a 0241 (dependência declarada no código)", () => {
  assert.match(readFileSync("supabase/migrations/0242_connect_fechamento_financeiro.sql", "utf8"), /exige a 0241/);
});
test("a correção edge_base_url está na 0241 e a 0242 não grava endereço de produção", () => {
  assert.match(readFileSync("supabase/migrations/0241_rotinas_resultado_por_execucao.sql", "utf8"), /edge_base_url/);
  assert.doesNotMatch(readFileSync("supabase/migrations/0242_connect_fechamento_financeiro.sql", "utf8").replace(/--[^\n]*/g, ""), /filsjhnfrpnqukedlkhf/);
});
