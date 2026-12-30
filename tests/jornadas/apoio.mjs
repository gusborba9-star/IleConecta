// Apoio das jornadas: contas, controle da bancada e vigilância (toda recusa da API ou erro na página que a jornada não esperava faz o teste falhar).
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
/** Jornadas que o código publicado hoje ainda reprova (corrigidas no repositório; entram no ar com `payments` e `platform-billing`). Só são puladas no ensaio com as funções antigas (JORNADA_FUNCOES), para não esconder o resto. */
export const antiga = (f) => !!process.env.JORNADA_FUNCOES && existsSync(`${process.env.JORNADA_FUNCOES}/${f}`);
export const noAr = antiga("payments") ? test.skip : test, noArCartao = antiga("platform-billing") ? test.skip : test;
export const API = "http://127.0.0.1:24331";
export const ctl = async (a, corpo = {}) => { const r = await fetch(`${API}/ctl/${a}`, { method: "POST", body: JSON.stringify(corpo) }); const j = await r.json(); if (!r.ok) throw new Error(`ctl ${a}: ${JSON.stringify(j)}`); return j; };
export const sql = (q, p = []) => ctl("sql", { sql: q, p });
export const um = async (q, p = []) => (await sql(q, p))[0];
export const SENHA = "Senha-Forte-2026!";
export const estado = () => ctl("estado");

/** Liga a vigilância numa página: erros de execução, telas de erro e recusas da API desde agora. */
export function vigiar(page) {
  const erros = []; page.on("pageerror", (e) => erros.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/WebSocket|realtime|Failed to load resource|ERR_/.test(m.text())) erros.push(`console: ${m.text().slice(0, 300)}`); });
  return erros;
}
export async function semRecusas(permitidas = []) {
  // Com o banco como está hoje em produção (JORNADA_ATE=230), o segundo fator (0240) ainda não existe e o app mostra que ele não está disponível.
  if (Number(process.env.JORNADA_ATE ?? 9999) < 240) permitidas = [...permitidas, /^404 POST .*\/rpc\/(my_mfa_status|mfa_enforced|platform_auto_attempt_resumed) /];
  // Idem para a 0245 e a 0246: o app usa o caminho alternativo (chamado no Suporte, extrato pelo livro).
  if (Number(process.env.JORNADA_ATE ?? 9999) < 245) permitidas = [...permitidas, /^404 POST .*\/rpc\/(report_content|admin_content_reports|my_house_statement|decline_staff_invite|admin_set_house_verified) /];
  // Idem para a 0247: sem ela, tarefas, "Passar" e "Salvar" não aparecem.
  if (Number(process.env.JORNADA_ATE ?? 9999) < 247) permitidas = [...permitidas, /^404 POST .*\/rpc\/(house_tasks_list|handoff_colleagues) /, /^404 GET .*\/post_saves/];
  if (Number(process.env.JORNADA_ATE ?? 9999) < 251 || (process.env.JORNADA_FORA ?? "").includes("0251")) permitidas = [...permitidas, /(admin_ai_budget|admin_ai_usage|ai_budget_open)/];   // função nova com o banco antigo: pergunta, recebe "não existe" e segue com os limites antigos
  if (antiga("payments")) permitidas = [...permitidas, /complete_cancel_refund .*reembolso em andamento/];   // mesmo defeito das jornadas `noAr`
  const { recusas } = await estado(); const resto = recusas.filter((r) => !permitidas.some((p) => p.test(`${r.s} ${r.m} ${r.u} ${typeof r.r === "string" ? r.r : JSON.stringify(r.r)}`)));
  await ctl("limpar"); expect(resto, "a API recusou algo que a jornada não esperava").toEqual([]);
}
/** Cadastro pela tela, como a pessoa faz; o primeiro aceite dos Termos também é feito na tela. */
export async function cadastrar(page, { tipo = "cliente", nome, email, cidade = "Salvador", uf = "BA" }) {
  await page.goto(`/register${tipo === "casa" ? "?tipo=casa" : ""}`);
  await page.locator("#register-name").fill(nome); await page.locator("#register-email").fill(email); await page.locator("#register-password").fill(SENHA);
  await page.locator("#register-city").fill(cidade); await page.locator("#register-state").selectOption(uf);
  if (tipo === "casa") await page.locator("#register-category").fill("Candomblé");
  await page.getByRole("button", { name: "Criar conta" }).click(); await expect(page).not.toHaveURL(/register/);
}
export async function entrar(page, email, senha = SENHA) {
  await page.goto("/login"); await page.getByLabel("E-mail").fill(email); await page.getByLabel("Senha", { exact: true }).fill(senha); await page.getByRole("button", { name: "Entrar", exact: true }).click(); await expect(page).not.toHaveURL(/login/);
}
export async function aceitar(page) {
  await expect(page.getByRole("button", { name: "Aceitar e continuar" })).toBeVisible();
  for (const c of await page.getByRole("checkbox").all()) await c.check();
  await page.getByRole("button", { name: "Aceitar e continuar" }).click(); await expect(page.getByRole("button", { name: "Aceitar e continuar" })).toHaveCount(0);
}

/** Páginas dos fornecedores externos: nada sai da máquina. Avatares e fontes de fora não podem ser pedidos (ver external-hosts). */
export async function isolar(contexto) {
  const fora = []; await contexto.route((u) => !["127.0.0.1", "localhost"].includes(u.hostname) && /^https?:/.test(u.protocol), (r) => { const u = r.request().url(); if (/^https:\/\/(checkout|connect)\.stripe\.com/.test(u)) return r.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>Página do provedor (simulada)</h1>" }); fora.push(u); return r.abort(); }); return fora;
}
/** Está na página de pagamento do provedor: paga (ou deixa vencer), o aviso assinado chega à função, e a pessoa volta ao app. */
export async function pagar(page, opcoes = {}) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 }); const cs = page.url().split("/").pop();
  const s = (await estado()).sessoes.find((x) => x.id === cs); if (opcoes.voltar) { await page.goto(s.nao); return s; } // desistiu: a página do provedor continua válida
  const r = await ctl("concluir", { cs, ...opcoes }); expect(r.status, r.corpo).toBe(200); await page.goto(s.ok); return s;
}
/** Cadastro de recebimento no Stripe Connect, pela tela Recebimentos. */
export async function ativarRecebimento(page) {
  await page.goto("/recebimentos"); await page.getByRole("button", { name: /Cadastrar recebimento/ }).click(); await page.waitForURL(/connect\.stripe\.com/); await ctl("conta", { conta: page.url().split("/").pop() });
  await page.goto("/pagamento/conta?s=ok"); await page.waitForTimeout(500); await page.goto("/recebimentos"); await expect(page.getByText("Ativo", { exact: true })).toBeVisible();
}
export const dispensarPalavra = async (page) => { const b = page.getByRole("button", { name: "Agora não" }).first(); await b.waitFor({ timeout: 6000 }).then(() => b.click()).catch(() => {}); };
/** Na janela de contratação: espera a tela saber o que a pessoa já aceitou, marca o que faltar e confirma. */
export async function confirmarContratacao(page, botao) {
  const d = page.getByRole("dialog"); await expect(d.getByRole("button", { name: botao })).toBeEnabled(); await page.waitForTimeout(400);
  for (const i of await d.locator("input[id^=ans-]").all()) await i.fill("Resposta da pessoa");
  for (const c of await d.getByRole("checkbox").all()) await c.check(); await d.getByRole("button", { name: botao }).click();
}
/** Faz o papel do aplicativo autenticador: o código de 6 números daquele segredo naquele instante. */
export const totp = (seg, quando = Date.now()) => { const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = ""; for (const c of seg.replace(/=+$/, "")) bits += abc.indexOf(c).toString(2).padStart(5, "0"); const k = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))), m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(quando / 30000))); const h = createHmac("sha1", k).update(m).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0"); };
