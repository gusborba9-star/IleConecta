// Conversa aberta com rede ruim: abre sozinha na nova tentativa, não some quando uma leitura falha e nunca volta no tempo com uma resposta atrasada.
import { test, expect } from "@playwright/test";
import { api, U } from "./_api.mjs";
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";
const ME = U(1), A = U(2), B = U(3), CA = "c0000000-0000-0000-0000-00000000000a", CB = "c0000000-0000-0000-0000-00000000000b";
const casa = { id: ME, account_type: "casa", display_name: "Casa Um", avatar_url: null, bio: null, city: "Natal", state: "RN", country: "BR", created_at: "2026-01-01T00:00:00Z" };
const house = { id: U(9), owner_id: ME, name: "Casa Um", category: "Terreiro", tags: [], cover_url: null, verified: false, offerings: "", plan: "intermediario", created_at: "2026-01-01T00:00:00Z", profiles: { avatar_url: null, bio: null } };
const T0 = Date.parse("2026-12-01T12:00:00Z"), msg = (n, text, de = A) => ({ id: U(1000 + n), conversation_id: CA, sender_id: de, text, from_assistant: false, created_at: new Date(T0 + n * 60000).toISOString(), read: true, delivered_at: null, deleted_at: null });
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "content-type": "application/json" }, erro = { status: 500, headers: cors, json: { message: "falha" } };
/** `s` manda em cada leitura: abrir, ler e pessoa são funções (n = quantas vezes já foi chamada). */
async function montar(page, s) {
  const n = { abrir: 0, ler: 0, pessoa: 0, lista: 0 }, enviadas = []; await page.setViewportSize({ width: 390, height: 780 }); await page.clock.install();
  await api(page, { rest: { profiles: casa, houses: [house], legal_consents: [{ doc_key: "termos_casa", doc_version: LEGAL_VERSION, accepted_at: "2026-11-01T10:00:00Z" }] }, rpc: { conversation_handoff_state: [] } });
  const rota = (re, f) => page.route(re, async (r) => (r.request().method() === "OPTIONS" ? r.fulfill({ headers: cors }) : r.fulfill(await f(r.request()))));
  const lista = [A, B].map((o, i) => ({ conversation_id: i ? CB : CA, other_id: o, other_name: i ? "Bruno" : "Ana", other_avatar: null, other_is_house: false, last_text: "previa", last_at: new Date(T0).toISOString(), last_from_assistant: false }));
  await rota(/rpc\/my_conversations/, () => (s.lista?.(++n.lista) ?? { headers: cors, json: lista })); await rota(/rpc\/open_conversation/, () => (s.abrir?.(++n.abrir) ?? { headers: cors, json: CA }));
  await rota(/rpc\/peer_info/, () => (s.pessoa?.(++n.pessoa) ?? { headers: cors, json: [{ id: A, name: "Ana", avatar_url: null, is_house: false, online: true }] }));
  await rota(/rest\/v1\/messages/, async (q) => { if (q.method() === "POST") { enviadas.push(q.postDataJSON()); return { status: 201, headers: cors, body: "" }; } const v = await s.ler(++n.ler); return Array.isArray(v) ? { headers: cors, json: [...v].reverse() } : v; });
  return { n, enviadas };
}
const passa = async (page, ms) => { await page.clock.runFor(ms); };
test("abrir falhou uma vez: a conversa abre sozinha, mostra as mensagens e deixa enviar", async ({ page }) => {
  let ok = false; const { enviadas } = await montar(page, { abrir: () => (ok ? null : erro), ler: () => [msg(1, "chegou sim")] }); await page.goto(`/mensagens/${A}`);
  await expect(page.getByText("Abrindo conversa…")).toBeVisible(); await expect(page.getByRole("button", { name: "Enviar mensagem" })).toBeDisabled(); ok = true; await passa(page, 2500);
  await expect(page.getByText("chegou sim")).toBeVisible(); await page.getByLabel("Mensagem", { exact: true }).fill("agora vai"); await page.getByRole("button", { name: "Enviar mensagem" }).click(); await expect.poll(() => enviadas.length).toBe(1); expect(enviadas[0]).toMatchObject({ conversation_id: CA, text: "agora vai" });
});
test("abrir falha por mais tempo: continua tentando sem recarregar a página", async ({ page }) => {
  let ok = false; await montar(page, { abrir: () => (ok ? null : erro), ler: () => [msg(1, "voltou a rede")] }); await page.goto(`/mensagens/${A}`); await expect(page.getByText("Abrindo conversa…")).toBeVisible(); await passa(page, 12_000); await expect(page.getByText("voltou a rede")).toHaveCount(0); ok = true; await passa(page, 10_500); await expect(page.getByText("voltou a rede")).toBeVisible();
});
test("leitura que falha não apaga a conversa da tela, nem a lista, nem fecha o contato", async ({ page }) => {
  let cai = false; const { n } = await montar(page, { ler: () => (cai ? erro : [msg(1, "mensagem guardada")]), pessoa: () => (cai ? erro : null), lista: () => (cai ? erro : null) }); await page.goto(`/mensagens/${A}`); await expect(page.getByText("mensagem guardada")).toBeVisible();
  cai = true; const antes = n.ler; await passa(page, 21_000); await expect.poll(() => n.ler).toBeGreaterThan(antes); await page.waitForTimeout(300); await expect(page.getByText("mensagem guardada")).toBeVisible(); await expect(page.getByLabel("Mensagem", { exact: true })).toBeVisible(); await expect(page.locator("aside button", { hasText: "Bruno" })).toHaveCount(1);
});
test("resposta atrasada não esconde a mensagem mais nova", async ({ page }) => {
  let solta; const presa = new Promise((r) => { solta = r; }); let etapa = 0;
  const { n } = await montar(page, { ler: async () => { if (etapa === 1) { etapa = 2; await presa; return [msg(1, "primeira")]; } return etapa === 2 ? [msg(1, "primeira"), msg(2, "segunda, mais nova")] : [msg(1, "primeira")]; } });
  await page.goto(`/mensagens/${A}`); await expect(page.getByText("primeira")).toBeVisible(); etapa = 1; await passa(page, 10_500); await expect.poll(() => etapa).toBe(2); await passa(page, 10_500); await expect(page.getByText("segunda, mais nova")).toBeVisible(); const x = n.ler; solta(); await page.waitForTimeout(500); expect(n.ler).toBe(x); await expect(page.getByText("segunda, mais nova")).toBeVisible();
});
