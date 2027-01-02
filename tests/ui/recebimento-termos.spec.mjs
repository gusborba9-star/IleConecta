// O aceite dos Termos da Casa não trava o cadastro de recebimento: é conferido no toque, na própria tela (ROADMAP 219).
import { test, expect } from "@playwright/test";
import { api, U } from "./_api.mjs";
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";
const ME = U(1), abrir = async (page, { versao = LEGAL_VERSION, leitura }) => {
  const calls = await api(page, {
    rest: { profiles: { id: ME, account_type: "casa", display_name: "Minha Casa", avatar_url: null, bio: null, city: "Salvador", state: "BA", country: "BR", created_at: "2026-01-01T00:00:00Z" }, legal_consents: [{ doc_key: "termos_casa", doc_version: versao, accepted_at: "2026-11-01T10:00:00Z" }], houses: [{ id: U(60), owner_id: ME, name: "Minha Casa", category: "Terreiro", tags: [], cover_url: null, verified: false, offerings: "", plan: "maximo", created_at: "2026-01-01T00:00:00Z", profiles: { avatar_url: null } }], stories: [], services: [], events: [], posts: [], service_orders: [] },
    rpc: { payments_enabled: true, record_consent: null, report_client_error: true, moments_feed: [], moments_published_today: 0 }, fn: { payments: { registered: false, charges_enabled: false, error: "fim do teste" } },
  });
  await page.route(/legal_consents\?select=id&/, (r) => r.fulfill(leitura)); await page.goto("/recebimentos"); return calls;
};
const onboard = (calls) => calls.filter((c) => c.name === "payments" && c.body?.action === "onboard").length;
test("leitura dos Termos falhando não trava quem já aceitou: o toque segue direto", async ({ page }) => {
  const calls = await abrir(page, { leitura: { status: 500, contentType: "application/json", body: "{}" } });
  const b = page.getByRole("button", { name: "Cadastrar recebimento" }); await expect(b).toBeEnabled(); await expect(page.getByText("Aceite antes")).toHaveCount(0); await b.click(); await expect.poll(() => onboard(calls)).toBe(1);
});
test("falta o aceite: a janela abre na própria tela e, aceitando, o cadastro segue", async ({ page }) => {
  const calls = await abrir(page, { versao: "2026-01-antiga", leitura: { status: 200, contentType: "application/json", body: "[]" } });
  await page.getByRole("button", { name: "Cadastrar recebimento" }).click(); const j = page.getByRole("dialog"); await expect(j).toBeVisible(); expect(onboard(calls)).toBe(0);
  await j.getByRole("checkbox").check(); await j.getByRole("button", { name: "Aceitar e continuar" }).click(); await expect.poll(() => onboard(calls)).toBe(1); expect(calls.some((c) => c.name === "record_consent")).toBe(true);
});
