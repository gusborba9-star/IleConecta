// Cada papel abre TODAS as telas que tem: nenhuma quebra, nenhuma chamada recusada, nenhum pedido a terceiros, sem rolagem lateral no celular.
import { test, expect, devices } from "@playwright/test";
import * as nav from "../../src/lib/adminNavCore.js";
import { cadastrar, aceitar, dispensarPalavra, vigiar, isolar, semRecusas, sql, um, ctl } from "./apoio.mjs";
const t = Date.now().toString(36);
const ROTAS = {
  casa: ["/", "/comunidade", "/descobrir", "/rituais", "/perfil", "/mensagens", "/impulsionar", "/destaques", "/pedidos", "/agenda", "/recebimentos", "/planos", "/planos?aba=mudar", "/planos?aba=cobrancas", "/seguranca", "/suporte", "/suporte/chamados", "/termos", "/creditos-de-audio", "/moderacao", "/painel/membros", "/divulgacao", "/reunioes", "/equipe", "/atendimento", "/pessoas"],
  cliente: ["/", "/comunidade", "/descobrir", "/rituais", "/perfil", "/perfil?aba=atividade", "/mensagens", "/seguranca", "/suporte", "/suporte/chamados", "/termos", "/reunioes", "/planos", "/admin"],
  administracao: Object.values(nav).filter(Array.isArray).flat().filter((x) => x?.module && x?.id).map((x) => `/admin?s=${x.module}&c=${x.id}`),
};
for (const [papel, rotas] of Object.entries(ROTAS)) test(`${papel}: ${rotas.length} telas`, async ({ browser }) => {
  test.setTimeout(240_000); const c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); const fora = await isolar(c), p = await c.newPage(), erros = vigiar(p), email = `${papel}${t}@x.test`; await ctl("limpar");
  await cadastrar(p, { tipo: papel === "casa" ? "casa" : "cliente", nome: `Conta ${papel}`, email }); await aceitar(p); await dispensarPalavra(p); const id = (await um("select id from auth.users where email=$1", [email])).id;
  if (papel === "casa") await sql("update houses set plan='maximo' where owner_id=$1", [id]);
  if (papel === "administracao") { await sql("update admins set is_owner=false"); await sql("insert into admins(user_id,is_owner) values ($1,true)", [id]); }
  for (const r of rotas) { await p.goto(r); await expect(p.locator("main")).toBeVisible(); await p.waitForTimeout(700); await expect(p.getByText(/Algo deu errado|Não foi possível carregar/i), r).toHaveCount(0); expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `rolagem lateral em ${r}`).toBeLessThanOrEqual(1); expect(erros.splice(0), r).toEqual([]); }
  expect(fora, "nada pode ser pedido a servidor de terceiros").toEqual([]); await semRecusas(); await c.close();
});
