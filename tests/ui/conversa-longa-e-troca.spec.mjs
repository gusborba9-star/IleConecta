// Conversa com mais de 200 mensagens mostra as novas; trocar de conversa não manda a mensagem para a pessoa anterior nem mistura as telas.
import { test, expect } from "@playwright/test";
import { api, U } from "./_api.mjs";
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";
const ME = U(1), A = U(2), B = U(3), CA = "c0000000-0000-0000-0000-00000000000a", CB = "c0000000-0000-0000-0000-00000000000b";
const casa = { id: ME, account_type: "casa", display_name: "Casa Um", avatar_url: null, bio: null, city: "Natal", state: "RN", country: "BR", created_at: "2026-01-01T00:00:00Z" };
const house = { id: U(9), owner_id: ME, name: "Casa Um", category: "Terreiro", tags: [], cover_url: null, verified: false, offerings: "", plan: "intermediario", created_at: "2026-01-01T00:00:00Z", profiles: { avatar_url: null, bio: null } };
const T0 = Date.parse("2026-12-01T12:00:00Z"), linha = (n, conv, de, text) => ({ id: U(1000 + n), conversation_id: conv, sender_id: de, text, from_assistant: false, created_at: new Date(T0 + n * 60000).toISOString(), read: true, delivered_at: null, deleted_at: null });
const longa = Array.from({ length: 450 }, (_, i) => linha(i, CA, i % 2 ? ME : A, `linha ${i + 1} fim`));
async function montar(page, { lento = 0 } = {}) {
  const enviadas = [];
  await api(page, { rest: { profiles: casa, houses: [house], legal_consents: [{ doc_key: "termos_casa", doc_version: LEGAL_VERSION, accepted_at: "2026-11-01T10:00:00Z" }] }, rpc: { conversation_handoff_state: [], my_conversations: [A, B].map((o, i) => ({ conversation_id: i ? CB : CA, other_id: o, other_name: i ? "Bruno" : "Ana", other_avatar: null, other_is_house: false, last_text: "oi", last_at: new Date(T0).toISOString(), last_from_assistant: false })) } });
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  await page.route(/rpc\/open_conversation/, async (r) => { if (r.request().method() === "OPTIONS") return r.fulfill({ headers: cors }); const o = r.request().postDataJSON().p_other; if (o === B && lento) await new Promise((x) => setTimeout(x, lento)); await r.fulfill({ headers: cors, json: o === B ? CB : CA }); });
  await page.route(/rpc\/peer_info/, async (r) => { if (r.request().method() === "OPTIONS") return r.fulfill({ headers: cors }); const o = r.request().postDataJSON().p_other; await r.fulfill({ headers: cors, json: [{ id: o, name: o === B ? "Bruno" : "Ana", avatar_url: null, is_house: false, online: true }] }); });
  await page.route(/rest\/v1\/messages/, async (r) => {
    const q = r.request(), u = new URL(q.url()); if (q.method() === "OPTIONS") return r.fulfill({ headers: { ...cors, "access-control-allow-methods": "*" } });
    if (q.method() === "POST") { enviadas.push(q.postDataJSON()); return r.fulfill({ status: 201, headers: cors, body: "" }); }
    const conv = (u.searchParams.get("conversation_id") ?? "").replace("eq.", ""), lista = conv === CA ? [...longa] : [linha(9000, CB, B, "sou o Bruno")]; if (/desc/.test(u.searchParams.get("order") ?? "")) lista.reverse(); // igual ao banco: ordena e só depois corta
    await r.fulfill({ headers: cors, json: lista.slice(0, Number(u.searchParams.get("limit") ?? 1000)) });
  }); return enviadas;
}
test("conversa longa abre na última mensagem e carrega as anteriores sem perder o lugar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await montar(page); await page.goto(`/mensagens/${A}`);
  await expect(page.getByText("linha 450 fim")).toBeInViewport(); await expect(page.getByText("linha 251 fim")).toHaveCount(1); await expect(page.getByText("linha 250 fim")).toHaveCount(0);
  await page.getByRole("button", { name: "Ver mensagens anteriores" }).click(); await expect(page.getByText("linha 51 fim")).toHaveCount(1); await expect(page.getByText("linha 251 fim")).toBeInViewport();
  await page.getByRole("button", { name: "Ver mensagens anteriores" }).click(); await expect(page.getByText("linha 1 fim")).toHaveCount(1); await expect(page.getByRole("button", { name: "Ver mensagens anteriores" })).toHaveCount(0);
});
test("trocar de conversa: a anterior fecha na hora e nada é enviado à pessoa errada", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 }); const enviadas = await montar(page, { lento: 1500 }); await page.goto(`/mensagens/${A}`); await expect(page.getByText("linha 450 fim")).toBeVisible();
  await page.getByLabel("Mensagem", { exact: true }).fill("segredo da Ana"); await page.getByRole("complementary", { name: "Conversas" }).getByRole("button", { name: /Bruno/ }).click();
  await page.waitForTimeout(400); await expect(page.getByText("linha 450 fim")).toHaveCount(0); const campo = page.getByLabel("Mensagem", { exact: true }); if (await campo.count()) { await campo.fill("para o Bruno"); await campo.press("Enter"); }
  await expect(page.getByText("sou o Bruno")).toBeVisible(); expect(enviadas).toEqual([]); await campo.fill("oi Bruno"); await campo.press("Enter"); await expect.poll(() => enviadas.length).toBe(1); expect(enviadas[0]).toMatchObject({ conversation_id: CB, text: "oi Bruno" });
});
