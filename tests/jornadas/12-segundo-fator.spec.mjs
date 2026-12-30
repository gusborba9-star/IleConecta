// Segundo fator de ponta a ponta, com o serviço de login real: cadastro (com desistência no meio), dois aplicativos, exigência ligada, painel que pede o código,
// casa que confirma sem perder a tela, aparelho perdido com liberação da administração e troca de senha protegida.
import { test, expect, devices } from "@playwright/test";
import { cadastrar, aceitar, entrar, vigiar, isolar, semRecusas, dispensarPalavra, sql, um, ctl, totp } from "./apoio.mjs";
test.skip(Number(process.env.JORNADA_ATE ?? 9999) < 259, "precisa da 0259");
const t = Date.now().toString(36), CASA = `mfa${t}@x.test`, ADM = `dono${t}@x.test`, NOVA = "outra-senha-forte-9";
let browser, casa, adm, dono, uid, s1, s2, sc; const erros = [];
const nova = async () => { const c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); await isolar(c); const p = await c.newPage(); erros.push(vigiar(p)); return p; };
const segredo = async (p) => (await p.locator("span.font-mono").innerText()).trim();
const digita = async (p, c, b = "Confirmar") => { await p.getByRole("textbox", { name: "Código de 6 números" }).fill(c); await p.getByRole("button", { name: b, exact: true }).click(); };
const fatores = async (u) => (await um("select count(*) filter (where status='verified')::int v, count(*)::int n from auth.mfa_factors where user_id=$1", [u]));
const exige = async () => (await um("select enforced from mfa_enforcement")).enforced;
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser: b }) => { browser = b; casa = await nova(); adm = await nova(); await ctl("limpar"); });
test.afterEach(async () => { for (const e of erros) expect(e.splice(0), "erro na tela").toEqual([]); });
test.afterAll(async () => { await sql("update mfa_enforcement set enforced=false"); }); // o banco é o mesmo das outras jornadas
test("contas e dono da plataforma", async () => {
  await cadastrar(casa, { tipo: "casa", nome: `Casa Trava ${t}`, email: CASA, cidade: "Porto Alegre", uf: "RS" }); await aceitar(casa); await dispensarPalavra(casa);
  await cadastrar(adm, { nome: "Dono da Trava", email: ADM, cidade: "Porto Alegre", uf: "RS" }); await aceitar(adm); await dispensarPalavra(adm);
  uid = (await um("select id from auth.users where email=$1", [CASA])).id; dono = (await um("select id from auth.users where email=$1", [ADM])).id;
  await sql("update admins set is_owner=false"); await sql("insert into admins(user_id,is_owner) values ($1,true)", [dono]); await semRecusas();
});
test("sem aplicativo o dono não liga a exigência; desistir do cadastro no meio não atrapalha o próximo", async () => {
  await adm.goto("/admin?s=plataforma&c=segundo-fator"); await expect(adm.getByText("Não exigido")).toBeVisible(); await expect(adm.getByRole("button", { name: "Exigir o segundo fator" })).toHaveCount(0);
  await expect(adm.getByText(/primeiro cadastre o seu aplicativo no quadro acima/)).toBeVisible();
  await adm.getByRole("button", { name: "Ativar segundo fator" }).click(); await expect(adm.getByAltText("QR code do segundo fator")).toBeVisible(); await adm.getByRole("button", { name: "Cancelar", exact: true }).click(); await expect(adm.getByRole("button", { name: "Ativar segundo fator" })).toBeVisible(); expect((await fatores(dono)).n).toBe(0);
  await adm.getByRole("button", { name: "Ativar segundo fator" }).click(); await expect(adm.getByAltText("QR code do segundo fator")).toBeVisible(); await adm.reload(); // fechou o app no meio: sobra um cadastro sem confirmar
  await adm.getByRole("button", { name: "Ativar segundo fator" }).click(); s1 = await segredo(adm); await digita(adm, totp(s1)); await expect(adm.getByText("Ativo", { exact: true })).toBeVisible(); expect(await fatores(dono)).toEqual({ v: 1, n: 1 });
  await expect(adm.getByText(/ninguém aqui dentro consegue liberar você/)).toBeVisible(); await adm.getByRole("button", { name: "Adicionar outro aplicativo" }).click(); s2 = await segredo(adm); expect(s2).not.toBe(s1); await digita(adm, totp(s2)); await expect.poll(async () => (await fatores(dono)).v).toBe(2); await expect(adm.getByAltText("QR code do segundo fator")).toHaveCount(0); await expect(adm.getByRole("button", { name: "Adicionar outro aplicativo" })).toHaveCount(0); await semRecusas();
});
test("o dono liga a exigência e fica no histórico", async () => {
  await adm.goto("/admin?s=plataforma&c=segundo-fator"); await adm.getByRole("button", { name: "Exigir o segundo fator" }).click(); await adm.getByRole("dialog").getByRole("button", { name: "Exigir", exact: true }).click(); await expect(adm.getByText("Exigido", { exact: true })).toBeVisible(); expect(await exige()).toBe(true);
  await adm.goto("/admin?s=historico"); await expect(adm.getByText("Exigência do segundo fator").first()).toBeVisible(); await semRecusas();
});
test("entrada nova: o painel pede o código, recusa o errado e abre com o SEGUNDO aplicativo, sem recarregar", async () => {
  const p = await nova(); await entrar(p, ADM); await p.goto("/admin"); await expect(p.getByRole("heading", { name: "Confirme o segundo fator" })).toBeVisible(); await expect(p.getByText("Área restrita")).toHaveCount(0);
  const certo = totp(s2), errado = String((Number(certo) + 1) % 1e6).padStart(6, "0"); await digita(p, errado); await expect(p.getByText(/Código incorreto/)).toBeVisible();
  await digita(p, totp(s2)); await expect(p.getByRole("heading", { name: "Painel da administração" })).toBeVisible(); await p.reload(); await expect(p.getByRole("heading", { name: "Painel da administração" })).toBeVisible();
  await p.context().close(); await semRecusas([/^4\d\d POST .*\/factors\/.*\/verify/]);
});
test("troca de aparelho pelo painel: cadastra o novo, retira o antigo e o último nunca sai", async () => {
  await adm.goto("/admin?s=plataforma&c=segundo-fator"); const l = adm.getByRole("list", { name: "Aplicativos cadastrados" }); await expect(l.getByRole("listitem")).toHaveCount(2); await adm.getByRole("button", { name: "Retirar Aplicativo 1" }).click(); await adm.getByRole("dialog").getByRole("button", { name: "Retirar", exact: true }).click(); await expect(adm.getByText("Aplicativo retirado.")).toBeVisible(); await expect.poll(async () => (await fatores(dono)).v).toBe(1);
  // Se a entrada tinha sido feita com o aplicativo retirado, o painel pede o código do que ficou.
  const campo = adm.getByRole("textbox", { name: "Código de 6 números" }); await expect(campo.or(l).first()).toBeVisible(); if (await campo.isVisible()) await digita(adm, totp(s2, Date.now() + 30000));
  await expect(l.getByRole("listitem")).toHaveCount(1); await expect(adm.getByRole("button", { name: /^Retirar/ })).toHaveCount(0); await adm.getByRole("button", { name: "Adicionar outro aplicativo" }).click(); await digita(adm, totp(await segredo(adm))); await expect(l.getByRole("listitem")).toHaveCount(2); await expect(adm.getByText("Exigido", { exact: true })).toBeVisible(); await semRecusas();
});
test("exigência ligada não obriga a casa: ela entra, cadastra o recebimento e nada pede código", async () => {
  expect(await exige()).toBe(true); await casa.goto("/seguranca"); await expect(casa.getByText(/^Opcional\./)).toBeVisible();
  await casa.goto("/recebimentos"); await casa.getByRole("button", { name: /Cadastrar recebimento/ }).click(); await casa.waitForURL(/connect\.stripe\.com/); await semRecusas();
});
test("casa que ESCOLHE ativar: entra só com a senha, e a ação com dinheiro pede o código na própria tela", async () => {
  await casa.goto("/seguranca"); await casa.getByRole("button", { name: "Ativar segundo fator" }).click(); sc = await segredo(casa); await digita(casa, totp(sc)); await expect(casa.getByText("Ativo", { exact: true })).toBeVisible();
  const p = await nova(); await entrar(p, CASA); await p.goto("/recebimentos"); const b = p.getByRole("button", { name: /recebimento|cadastro/i }).first(); await b.click(); const d = p.getByRole("dialog", { name: "Confirme que é você" }); await expect(d).toBeVisible();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true); await digita(p, totp(sc, Date.now() + 30000)); await expect(d).toHaveCount(0); await expect(p).toHaveURL(/recebimentos/); await b.click(); await p.waitForURL(/connect\.stripe\.com/); await p.context().close(); await semRecusas([/^403 POST .*\/payments/]);
});
test("dono sem o código abre Minha atividade: nenhuma janela aparece sozinha", async () => {
  const p = await nova(); await entrar(p, ADM); const r = p.waitForResponse((x) => /functions\/v1\/payments/.test(x.url()) && /refund_pending/.test(x.request().postData() ?? ""), { timeout: 8000 }).catch(() => null); await p.goto("/perfil?aba=atividade"); const x = await r; if (x) expect(x.status()).toBe(200);
  await expect(p.getByRole("dialog", { name: "Confirme que é você" })).toHaveCount(0); await p.context().close(); await semRecusas();
});
test("perdeu o aparelho: pede, cancela, pede de novo; o dono só libera depois das 24 horas e a casa cadastra outro", async () => {
  const p = await nova(); await entrar(p, CASA); await p.goto("/seguranca"); await p.getByRole("button", { name: "Perdi meu aplicativo do segundo fator" }).click(); await p.getByRole("button", { name: "Cancelar pedido" }).click(); await expect(p.getByText("Pedido cancelado.")).toBeVisible();
  await p.getByRole("button", { name: "Perdi meu aplicativo do segundo fator" }).click(); await expect(p.getByText(/só pode liberar a partir de/)).toBeVisible();
  await adm.goto("/admin?s=plataforma&c=segundo-fator"); const li = adm.getByRole("listitem").filter({ hasText: `Casa Trava ${t}` }); await expect(li).toHaveCount(1); await expect(li.getByRole("button", { name: "Liberar" })).toBeDisabled();
  await sql("update mfa_recovery_requests set eligible_at = now() - interval '1 minute' where user_id=$1 and status='aberto'", [uid]); await adm.reload(); await li.getByRole("button", { name: "Liberar" }).click(); await adm.getByRole("dialog").getByRole("button", { name: "Liberar", exact: true }).click(); await expect(adm.getByText("Conta liberada.")).toBeVisible(); await expect(adm.getByText("Nenhum pedido em aberto.")).toBeVisible(); expect((await fatores(uid)).n).toBe(0);
  await p.goto("/seguranca"); await p.getByRole("button", { name: "Ativar segundo fator" }).click(); sc = await segredo(p); await digita(p, totp(sc)); await expect(p.getByText("Ativo", { exact: true })).toBeVisible(); await p.context().close(); await semRecusas();
});
test("trocar a senha com segundo fator: sem o código não troca; com ele, a senha nova vale", async () => {
  const p = await nova(); await entrar(p, CASA); await p.goto("/redefinir-senha"); await expect(p.getByText(/Digite o código do aplicativo autenticador para poder criar a nova senha/)).toBeVisible(); await expect(p.getByLabel("Nova senha")).toHaveCount(0);
  await digita(p, totp(sc, Date.now() + 30000), "Continuar"); await p.locator("#rp-pw").fill(NOVA); await p.locator("#rp-pw2").fill(NOVA); await p.getByRole("button", { name: "Salvar nova senha" }).click(); await expect(p.getByText("Senha alterada.")).toBeVisible();
  const q = await nova(); await entrar(q, CASA, NOVA); await p.context().close(); await q.context().close(); await semRecusas();
});
test("o dono desliga a exigência e a senha volta a bastar", async () => {
  await adm.goto("/admin?s=plataforma&c=segundo-fator"); await adm.getByRole("button", { name: "Deixar de exigir" }).click(); await adm.getByRole("dialog").getByRole("button", { name: "Deixar de exigir", exact: true }).click(); await expect(adm.getByText("Não exigido")).toBeVisible(); expect(await exige()).toBe(false);
  const p = await nova(); await entrar(p, ADM); await p.goto("/admin"); await expect(p.getByRole("heading", { name: "Painel da administração" })).toBeVisible(); await p.context().close(); await semRecusas();
});
