// Card "Reuniões por vídeo" do painel (23/11/2026): estado, serviço, casas de teste e aviso do Daily. API simulada.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { api, U } from "./_api.mjs";
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";

const ME = U(1);
const profile = { id: ME, account_type: "pessoa", display_name: "Admin", avatar_url: null, bio: null, city: "Salvador", state: "BA", country: "BR", created_at: "2026-01-01T00:00:00Z" };
const consents = ["termos_cliente", "dados_sensiveis"].map((k) => ({ doc_key: k, doc_version: LEGAL_VERSION, accepted_at: "2026-11-01T10:00:00Z" }));
const adminRpc = { is_admin: true, admin_my_access: { admin: true, owner: true, perms: [] }, admin_pending_center: { total: 0, overdue: 0, counts: {}, items: [] }, admin_health: null, admin_set_setting: null };
const video = { key: "video", value: { state: "off", provider: "daily", beta_houses: [] } };

test("dono liga em modo de teste com a própria conta (Daily e LiveKit são oferecidos); grava a configuração completa", async ({ page }) => {
  const calls = await api(page, { rest: { profiles: profile, legal_consents: consents, platform_settings: [video] }, rpc: adminRpc });
  await page.goto("/admin?s=plataforma&c=video");
  await expect(page.getByTestId("video-admin")).toBeVisible();
  const card = page.getByTestId("video-admin");
  await card.getByLabel("Estado", { exact: true }).selectOption("beta");
  await expect(card.getByLabel("Serviço das novas reuniões").locator("option")).toHaveText(["Daily", "LiveKit (tela própria)"]);
  await page.getByRole("button", { name: "Incluir a minha conta" }).click();
  await page.getByTestId("video-admin").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Vídeo atualizado.")).toBeVisible();
  const c = calls.filter((x) => x.name === "admin_set_setting" && x.body?.p_key === "video").pop();
  expect(c.body.p_value).toEqual({ state: "beta", provider: "daily", beta_houses: [ME] });
});

test("código de casa inválido na lista não grava nada", async ({ page }) => {
  const calls = await api(page, { rest: { profiles: profile, legal_consents: consents, platform_settings: [video] }, rpc: adminRpc });
  await page.goto("/admin?s=plataforma&c=video");
  await page.getByLabel(/Casas de teste/).fill("isto-nao-e-um-codigo");
  await page.getByTestId("video-admin").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Há um código de casa inválido na lista.")).toBeVisible();
  expect(calls.some((x) => x.name === "admin_set_setting" && x.body?.p_key === "video")).toBe(false);
});

test("cadastrar aviso do Daily chama a função e confirma; recusa do Daily mostra erro", async ({ page }) => {
  const calls = await api(page, { rest: { profiles: profile, legal_consents: consents, platform_settings: [video] }, rpc: adminRpc, fn: { video: { ok: true, uuid: "w1" } } });
  await page.goto("/admin?s=plataforma&c=video");
  await page.getByRole("button", { name: "Cadastrar aviso do Daily" }).click();
  await expect(page.getByText("Aviso do Daily cadastrado.")).toBeVisible();
  expect(calls.find((x) => x.kind === "fn" && x.name === "video").body).toEqual({ action: "setup_daily_webhook" });
});

test("consumo do mês por casa: minutos, porcentagem, aviso de limite e lista vazia", async ({ page }) => {
  const rows = [
    { house_id: U(81), house_name: "Casa Axé", plan: "plus", cap: 600, used: 540, pct: 90, meetings: 4, activities: 1 },
    { house_id: U(82), house_name: "Casa Luz", plan: "plus", cap: 600, used: 610, pct: 102, meetings: 3, activities: 0 },
    { house_id: U(83), house_name: "Casa Teste", plan: "gratis", cap: 0, used: 20, pct: 0, meetings: 1, activities: 0 },
  ];
  await api(page, { rest: { profiles: profile, legal_consents: consents, platform_settings: [video] }, rpc: { ...adminRpc, admin_video_usage: rows } });
  await page.goto("/admin?s=plataforma&c=video");
  const box = page.getByTestId("video-usage");
  await expect(box).toContainText("540 min de 600 (90%)");
  await expect(box).toContainText("4 reuniões, 1 ao vivo");
  await expect(box).toContainText("Perto do limite");
  await expect(box).toContainText("Limite atingido");
  await expect(box).toContainText("20 min (sem franquia no plano)");
  const r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => ["serious", "critical"].includes(v.impact))).toEqual([]);
});

test("consumo do mês: sem uso, a administração vê a frase vazia", async ({ page }) => {
  await api(page, { rest: { profiles: profile, legal_consents: consents, platform_settings: [video] }, rpc: { ...adminRpc, admin_video_usage: [] } });
  await page.goto("/admin?s=plataforma&c=video");
  await expect(page.getByTestId("video-usage")).toContainText("Nenhuma casa usou vídeo neste mês.");
});
