// Segundo fator nas telas, com a API simulada: painel trancado não vira "Área restrita", menu mantém o caminho, celular sem rolagem lateral e acessibilidade.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { api, U, CORS, SESSION, noHScroll } from "./_api.mjs";
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";
const profile = { id: U(1), account_type: "pessoa", display_name: "Admin", avatar_url: null, bio: null, city: "Salvador", state: "BA", country: "BR", created_at: "2026-01-01T00:00:00Z" };
const consents = ["termos_cliente", "dados_sensiveis"].map((k) => ({ doc_key: k, doc_version: LEGAL_VERSION, accepted_at: "2026-11-01T10:00:00Z" }));
const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (aal) => `${b({ alg: "HS256", typ: "JWT" })}.${b({ sub: U(1), aal, exp: 4000000000, amr: [] })}.assinatura`;
const FILA = [{ id: U(8), name: "Casa Luz do Oriente", kind: "casa", status: "aberto", requested_at: "2026-12-28T10:00:00Z", eligible_at: "2026-12-29T10:00:00Z", mine: false }, { id: U(9), name: "Ana <b>x</b>", kind: "pessoa", status: "aberto", requested_at: "2026-12-29T10:00:00Z", eligible_at: "2099-01-01T10:00:00Z", mine: false }];
async function setup(page, { aal = "aal1", admin = false, enforced = true, apps = 1, extra = {} } = {}) {
  await page.setViewportSize({ width: 360, height: 740 });
  const calls = await api(page, { rest: { profiles: profile, legal_consents: consents, platform_settings: [], mfa_recovery_requests: [] }, rpc: { is_admin: admin, admin_my_access: { admin: true, owner: true, perms: [] }, my_mfa_status: { enforced, aal2: aal === "aal2", privileged: true }, admin_mfa_recovery_list: FILA, admin_pending_center: { total: 0, overdue: 0, counts: {}, items: [] }, ...extra } });
  const factors = Array.from({ length: apps }, (_, i) => ({ id: U(50 + i), status: "verified", factor_type: "totp", friendly_name: `Aplicativo ${i + 1}` })), user = { ...SESSION.user, factors };
  await page.addInitScript((s) => localStorage.setItem("sb-sb-auth-token", JSON.stringify(s)), { ...SESSION, access_token: jwt(aal), user });
  await page.route("http://sb.test/auth/v1/user", (r) => r.fulfill({ status: r.request().method() === "OPTIONS" ? 204 : 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(user) }));
  return calls;
}
const axe = async (page) => expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
test("exigido e sem código: o painel pede o segundo fator, não diz que a área é restrita", async ({ page }) => {
  const calls = await setup(page); await page.goto("/admin"); await expect(page.getByRole("heading", { name: "Confirme o segundo fator" })).toBeVisible(); await expect(page.getByRole("textbox", { name: "Código de 6 números" })).toBeVisible(); await expect(page.getByText("Área restrita")).toHaveCount(0);
  expect(calls.some((c) => /^admin_(metrics|audit_feed|pending_center)$/.test(c.name)), "nenhuma consulta do painel antes do código").toBe(false); await noHScroll(page); await axe(page); await page.screenshot({ path: "test-results/mfa-porta.png", fullPage: true });
});
test("quem não é da administração continua vendo Área restrita, sem pedido de código", async ({ page }) => {
  await setup(page, { extra: { admin_my_access: { admin: false, owner: false, perms: [] } } }); await page.goto("/admin"); await expect(page.getByText("Área restrita à administração.")).toBeVisible(); await expect(page.getByRole("heading", { name: "Confirme o segundo fator" })).toHaveCount(0);
});
test("tela do dono: estado, um aplicativo só avisa, quem está no prazo não pode ser liberado", async ({ page }) => {
  await setup(page, { aal: "aal2", admin: true }); await page.goto("/admin?s=plataforma&c=segundo-fator"); await expect(page.getByText("Exigido", { exact: true })).toBeVisible(); await expect(page.getByText(/o recomendado é 2/)).toBeVisible();
  const li = page.getByRole("listitem").filter({ hasText: "Pedido em" }); await expect(li).toHaveCount(2); await expect(li.nth(0).getByRole("button", { name: "Liberar" })).toBeEnabled(); await expect(li.nth(1).getByRole("button", { name: "Liberar" })).toBeDisabled(); await expect(li.nth(1)).toContainText("Ana <b>x</b>"); await noHScroll(page); await axe(page); await page.screenshot({ path: "test-results/mfa-dono.png", fullPage: true });
});
test("retirada que falha não some: o pedido vira Concluir", async ({ page }) => {
  let aprovado = false; const calls = await setup(page, { aal: "aal2", admin: true, extra: { admin_mfa_recovery_decide: () => { aprovado = true; return "aprovado"; }, admin_mfa_recovery_list: () => (aprovado ? [{ ...FILA[0], status: "aprovado" }] : [FILA[0]]) } });
  await page.route("http://sb.test/functions/v1/support-admin", (r) => r.fulfill({ status: r.request().method() === "OPTIONS" ? 204 : 502, headers: { ...CORS, "content-type": "application/json" }, body: '{"error":"falha_auth"}' }));
  await page.goto("/admin?s=plataforma&c=segundo-fator"); await page.getByRole("button", { name: "Liberar" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Liberar", exact: true }).click(); await expect(page.getByText(/faltou retirar os aplicativos/)).toBeVisible(); await expect(page.getByRole("button", { name: "Concluir" })).toBeVisible(); await expect(page.getByRole("button", { name: "Recusar" })).toHaveCount(0);
  await page.getByRole("button", { name: "Concluir" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Liberar", exact: true }).click(); await expect(page.getByText(/faltou retirar/).first()).toBeVisible(); expect(calls.filter((c) => c.name === "admin_mfa_recovery_decide")).toHaveLength(1);
});
test("sem resposta do serviço de login, a tela diz isso e não oferece cadastro novo", async ({ page }) => {
  await setup(page); await page.unroute("http://sb.test/auth/v1/user"); await page.route("http://sb.test/auth/v1/user", (r) => r.fulfill({ status: 500, headers: CORS, body: "{}" })); await page.goto("/seguranca"); await expect(page.getByText("Não foi possível consultar o segundo fator agora.")).toBeVisible(); await expect(page.getByRole("button", { name: "Ativar segundo fator" })).toHaveCount(0);
});
test("acesso corrompido no aparelho: a tela avisa e deixa tentar de novo, sem ficar carregando para sempre", async ({ page }) => {
  const erros = []; page.on("pageerror", (e) => erros.push(e.message)); await setup(page); await page.addInitScript((s) => localStorage.setItem("sb-sb-auth-token", JSON.stringify(s)), { ...SESSION, access_token: "aaa.bbb.ccc" }); await page.goto("/seguranca");
  await expect(page.getByText("Não foi possível consultar o segundo fator agora.")).toBeVisible(); await page.getByRole("button", { name: "Tentar de novo" }).click(); await expect(page.getByText("Não foi possível consultar o segundo fator agora.")).toBeVisible(); expect(erros).toEqual([]);
});
test("todo mundo chega à Segurança pelo menu, sem saber o endereço: cliente e casa no celular, e no computador", async ({ page }) => {
  await setup(page, { extra: { admin_my_access: { admin: false, owner: false, perms: [] } } }); await page.goto("/"); await page.getByRole("button", { name: "Menu da conta" }).click(); const m = page.getByRole("dialog", { name: "Menu" }); await expect(m.getByRole("link", { name: "Segurança da conta" })).toHaveCount(1); await noHScroll(page);
  await m.getByRole("link", { name: "Segurança da conta" }).click(); await expect(page).toHaveURL(/\/seguranca$/); await expect(page.getByText("Segundo fator (aplicativo autenticador)")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 }); await page.goto("/"); await page.getByRole("button", { name: "Menu da conta" }).click(); await page.getByRole("button", { name: "Segurança da conta" }).click(); await expect(page).toHaveURL(/\/seguranca$/);
});
