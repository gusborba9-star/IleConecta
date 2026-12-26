// Direitos do titular pela tela: baixar os próprios dados (cliente e casa) e excluir a conta sem deixar restos.
import { test, expect, devices } from "@playwright/test";
import { readFileSync } from "node:fs";
import { cadastrar, aceitar, vigiar, isolar, semRecusas, dispensarPalavra, sql, um, ctl } from "./apoio.mjs";
const t = Date.now().toString(36), NOME = `Casa Fonte ${t}`, em = (k) => `${k}10${t}@x.test`, ATE = Number(process.env.JORNADA_ATE ?? 9999);
let casa, cli, pg = {}, erros = {}, dono, hid, uid, post;
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => { for (const k of ["casa", "cli"]) { const c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175", acceptDownloads: true }); c.setDefaultTimeout(12_000); await isolar(c); pg[k] = await c.newPage(); erros[k] = vigiar(pg[k]); } ({ casa, cli } = pg); await ctl("limpar"); });
test.afterEach(() => { for (const k of Object.keys(erros)) expect(erros[k].splice(0), `erro na tela (${k})`).toEqual([]); });
const baixar = async (p) => { await p.goto("/suporte"); const [d] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: /Baixar meus dados/ }).click()]); expect(d.suggestedFilename()).toBe("meus-dados-ile-conecta.json"); return JSON.parse(readFileSync(await d.path(), "utf8")); };

test("cada pessoa baixa só o que é dela", async () => {
  await cadastrar(casa, { tipo: "casa", nome: NOME, email: em("casa"), cidade: "Belém", uf: "PA" }); await cadastrar(cli, { nome: "Lia Titular", email: em("cli"), cidade: "Belém", uf: "PA" }); for (const p of [casa, cli]) { await aceitar(p); await dispensarPalavra(p); }
  dono = (await um("select id from auth.users where email=$1", [em("casa")])).id; uid = (await um("select id from auth.users where email=$1", [em("cli")])).id; hid = (await um("select id from houses where owner_id=$1", [dono])).id; post = (await um("insert into posts(house_id,content) values ($1,'Aviso da fonte') returning id", [hid])).id;
  await sql("insert into post_likes(post_id,user_id) values ($1,$2)", [post, uid]); await sql("insert into house_members(house_id,user_id,display_name,note,monthly_cents) values ($1,$2,'Lia','anotação só da casa',4000)", [hid, uid]);
  const a = await baixar(cli), c = await baixar(casa), ta = JSON.stringify(a), tc = JSON.stringify(c); expect(a.perfil.display_name).toBe("Lia Titular"); expect(a.aceites.length).toBeGreaterThan(0); expect(c.casas[0].nome).toBe(NOME); expect(ta).not.toContain("anotação só da casa"); expect(ta).not.toContain(em("casa")); expect(tc).not.toMatch(/Lia|cli10/);
  if (ATE >= 248) { expect(a.curtidas[0].publicacao).toBe("Aviso da fonte"); expect(a.membro_de[0].casa).toBe(NOME); expect(c.conteudo_da_casa.publicacoes[0].texto).toBe("Aviso da fonte"); expect(a.conteudo_da_casa).toBeNull(); } await semRecusas();
});
test("conta excluída não deixa nome, tarefa nem publicação salva para trás", async () => {
  test.skip(ATE < 249, "a exclusão completa chega com a 0249"); await sql("insert into post_saves(post_id,user_id) values ($1,$2)", [post, uid]); await sql("insert into house_tasks(house_id,title,person_id) values ($1,'Ligar para a Lia',$2)", [hid, uid]); await sql("insert into notifications(user_id,text,actor_id) values ($1,'Lia Titular curtiu',$2)", [dono, uid]);
  await sql("insert into account_deletion_requests(user_id,execute_after) values ($1,now()-interval '1 minute')", [uid]); await expect.poll(async () => { await ctl("rotina", { job: "run-account-deletions" }); return (await um("select display_name n from profiles where id=$1", [uid])).n; }, { timeout: 20_000 }).toBe("Conta excluída");
  const r = await um("select (select count(*)::int from post_saves where user_id=$1)+(select count(*)::int from house_tasks where person_id=$1)+(select count(*)::int from notifications where actor_id=$1) n", [uid]); expect(r.n).toBe(0); await casa.goto("/pessoas"); await expect(casa.getByText(/Lia/)).toHaveCount(0); await semRecusas();
});
