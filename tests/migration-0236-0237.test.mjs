// Guardas estáticas das migrations 0236/0237 (versionadas, não aplicadas). A prova de comportamento está em supabase/verify/verify_0236_0237.mjs (PG real).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const m236 = readFileSync("supabase/migrations/0236_indices_de_chaves_estrangeiras.sql", "utf8");
const m237 = readFileSync("supabase/migrations/0237_politicas_de_leitura_unicas.sql", "utf8");
const r236 = readFileSync("supabase/rollback/0236_rollback.sql", "utf8");
const r237 = readFileSync("supabase/rollback/0237_rollback.sql", "utf8");

test("0236: 18 índices, todos 'if not exists', sem CONCURRENTLY, cada um com reversão", () => {
  const names = [...m236.matchAll(/create index if not exists (\w+) on public\.(\w+) \((\w+)\)/g)];
  assert.equal(names.length, 18);
  assert.equal(new Set(names.map((n) => n[1])).size, 18);
  assert.ok(!/concurrently/i.test(m236));
  for (const n of names) assert.ok(r236.includes(`public.${n[1]}`), n[1]);
  assert.ok(names.every((n) => n[1].endsWith("_fk")));
});
test("0236: não duplica índice existente (nome ou tabela+coluna iniciais) em nenhuma migration anterior", () => {
  const prev = readdirSync("supabase/migrations").filter((f) => f < "0236").map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
  for (const n of m236.matchAll(/create index if not exists (\w+) on public\.(\w+) \((\w+)\)/g)) {
    assert.ok(!new RegExp(`index\\s+(if not exists\\s+)?${n[1]}\\b`, "i").test(prev), `nome repetido ${n[1]}`);
    assert.ok(!new RegExp(`create (unique )?index[^;]*on (public\\.)?${n[2]}\\s*(using \\w+\\s*)?\\(\\s*${n[3]}\\b`, "i").test(prev), `índice equivalente já existe: ${n[2]}(${n[3]})`);
  }
});
test("0237: função member_owns_due é definer com search_path fixo, guarda auth.uid() e só 'authenticated' executa", () => {
  assert.match(m237, /function public\.member_owns_due\(p_due uuid\)[\s\S]*security definer set search_path = public/);
  assert.match(m237, /\(select auth\.uid\(\)\) is not null/);
  assert.match(m237, /revoke all on function public\.member_owns_due\(uuid\) from public, anon;/);
  assert.match(m237, /grant execute on function public\.member_owns_due\(uuid\) to authenticated;/);
  assert.ok(!/grant[^;]*member_owns_due[^;]*anon/i.test(m237));
});
test("0237: payments_read usa a função e mantém as 3 origens (reserva, mensalidade, pedido); nenhuma política aberta (true)", () => {
  assert.match(m237, /create policy payments_read on public\.payments for select to authenticated/);
  assert.match(m237, /member_owns_due\(member_due_id\)/);
  assert.ok(!/using \(\s*true\s*\)/i.test(m237));
  assert.ok(!/to (anon|public)/i.test(m237.replace(/settings_read_anon[^;]*to anon[^;]*;/, "")), "só platform_settings (visitante) fala com anon");
});
test("0237: toda política removida é recriada na reversão e a função cai com ela", () => {
  for (const p of ["events_write", "services_write", "waitlist_house", "waitlist_self", "payments_read_member", "payments_read_orders", "settings_read_video"]) assert.ok(r237.includes(p), p);
  assert.match(r237, /drop function if exists public\.member_owns_due\(uuid\)/);
});
test("o aplicativo não depende de ler a tabela payments como membro: mensalidade vai por my_memberships (RPC) e pela função 'payments' (service role, confere o dono)", () => {
  const members = readFileSync("src/lib/members.ts", "utf8");
  assert.match(members, /run\("my_memberships"/);
  const fn = readFileSync("supabase/functions/payments/index.ts", "utf8");
  assert.match(fn, /Este pagamento não é seu/);
  const refunds = readFileSync("src/lib/refunds.ts", "utf8");
  assert.match(refunds, /select\("reservation_id, order_id"\)/);
});
