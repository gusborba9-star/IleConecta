// Planos, créditos e assistente: comprar respostas, assinar, usar a franquia, vender pela conversa, passar para a casa e voltar, mensalidade de membro, equipe, divulgação e cancelamento com devolução.
import { test, expect, devices } from "@playwright/test";
import { cadastrar, aceitar, vigiar, isolar, semRecusas, pagar, ativarRecebimento, dispensarPalavra, confirmarContratacao, sql, um, estado, ctl, antiga } from "./apoio.mjs";
const t = Date.now().toString(36), CASA = `beta${t}@x.test`, CLI = `ana${t}@x.test`, EQ = `eq${t}@x.test`;
let casa, cli, eq, pg = {}, erros = {}, dono, hid, uid;
const ultimo = (p) => p.getByRole("dialog").getByRole("button").last().click();
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  for (const k of ["casa", "cli", "eq"]) { const c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); await isolar(c); pg[k] = await c.newPage(); erros[k] = vigiar(pg[k]); }
  ({ casa, cli, eq } = pg); await ctl("limpar");
});
test.afterEach(async () => { for (const k of Object.keys(erros)) expect(erros[k].splice(0), `erro na tela (${k})`).toEqual([]); });
test("contas", async () => {
  await cadastrar(casa, { tipo: "casa", nome: `Casa Beta ${t}`, email: CASA, cidade: "Recife", uf: "PE" }); await aceitar(casa); await dispensarPalavra(casa);
  await cadastrar(cli, { nome: "Ana Cliente", email: CLI, cidade: "Recife", uf: "PE" }); await aceitar(cli); await dispensarPalavra(cli);
  await cadastrar(eq, { nome: "Edu Equipe", email: EQ, cidade: "Recife", uf: "PE" }); await aceitar(eq); await dispensarPalavra(eq);
  dono = (await um("select id from auth.users where email=$1", [CASA])).id; uid = (await um("select id from auth.users where email=$1", [CLI])).id; hid = (await um("select id from houses where owner_id=$1", [dono])).id; await semRecusas();
});
test("plano Grátis: compra 80 respostas e a assistente passa a ter saldo", async () => {
  await casa.goto("/planos"); await casa.getByRole("button", { name: /80 respostas/ }).click(); await pagar(casa, { repetir: 2 });
  await expect.poll(async () => (await um("select coalesce(sum(remaining),0)::int n from ai_credit_packs where house_id=$1", [hid])).n).toBe(80); await semRecusas();
});
test("assina o Premium com CPF, uma cobrança só, e o plano muda na hora", async () => {
  await casa.goto("/planos?aba=mudar"); await casa.getByRole("button", { name: "Assinar este plano" }).last().click(); await casa.getByRole("button", { name: "Pagar com cartão" }).click(); await expect(casa.getByText("Informe um CPF ou CNPJ válido para contratar.")).toBeVisible();
  await casa.getByLabel("CPF ou CNPJ da casa").fill("52998224725"); await casa.getByRole("button", { name: "Pagar com cartão" }).click();
  await pagar(casa, { repetir: 2 }); await expect.poll(async () => (await um("select plan from houses where id=$1", [hid])).plan).toBe("maximo");
  expect((await um("select count(*)::int n from platform_charges where house_id=$1 and kind='plan' and status='paga'", [hid])).n).toBe(1); await semRecusas();
});

const casaOffline = async () => { await casa.goto("about:blank"); await sql("update profiles set last_seen_at = now() - interval '1 hour' where id=$1", [dono]); };
const dizer = async (p, txt) => { await p.getByRole("textbox", { name: "Mensagem" }).fill(txt); await p.getByRole("button", { name: /^Enviar( mensagem)?$/ }).click(); await expect(p.getByText(txt).last()).toBeVisible(); };
test("casa offline: a assistente responde e usa a franquia do plano, não o pacote comprado", async () => {
  await ativarRecebimento(casa);
  await casa.goto(`/casa/${dono}`); await casa.getByRole("tab", { name: "Serviços" }).click(); await casa.getByRole("button", { name: "Novo serviço" }).first().click();
  await casa.locator("#sv-title").fill("Limpeza espiritual"); await casa.locator("#sv-desc").fill("Limpeza espiritual à distância com ervas e velas."); await casa.locator("#sv-price").fill("15000"); await casa.getByRole("radio", { name: "Limpeza espiritual", exact: true }).check({ force: true }); await casa.getByRole("radio", { name: /Transmissão/ }).check(); await casa.getByRole("button", { name: "Adicionar serviço" }).click(); await expect(casa.getByRole("heading", { name: "Limpeza espiritual" })).toBeVisible();
  await casaOffline(); await ctl("ia", { padrao: "Olá! Sou a assistente da casa. Posso ajudar com serviços e rituais." });
  await cli.goto(`/casa/${dono}`); await cli.getByRole("button", { name: "Chat" }).click(); await dizer(cli, "Boa tarde, vocês fazem limpeza?"); await expect(cli.getByText("Sou a assistente da casa").last()).toBeVisible();
  expect((await um("select coalesce(sum(remaining),0)::int n from ai_credit_packs where house_id=$1", [hid])).n).toBe(80); expect((await um("select count(*)::int n from assistant_usage where house_id=$1", [hid])).n).toBe(1); await semRecusas();
});
test("a assistente fecha a venda no chat: botão de pagamento, pedido pago e comissão de 4%", async () => {
  await ctl("ia", { fila: ["A limpeza espiritual custa R$ 150,00 e é feita à distância. [[PAGAR: Limpeza espiritual]]"] }); await dizer(cli, "Quero contratar a limpeza, sim."); 
  await cli.getByRole("button", { name: "Ir para o pagamento" }).first().click(); const d = cli.getByRole("dialog"); if (await d.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await confirmarContratacao(cli, /Enviar pedido|Confirmar/);
  await pagar(cli); const o = await um("select o.status::text s, p.fee_cents f, p.gross_cents g from service_orders o join payments p on p.order_id=o.id where o.client_id=$1", [uid]); expect(o).toEqual({ s: "confirmado", f: 600, g: 15000 }); await semRecusas();
});
test("a assistente passa a conversa; a casa assume no mesmo chat, responde e devolve", async () => {
  await ctl("ia", { fila: ["Vou passar para a casa, que responde por aqui assim que puder. [[CASA: luto na família]]"] }); await cli.goto(`/mensagens/${dono}`); await dizer(cli, "Perdi meu pai e preciso conversar com alguém da casa.");
  await expect.poll(async () => (await um("select count(*)::int n from notifications where user_id=$1 and kind='handoff'", [dono])).n).toBeGreaterThan(0);
  await casa.goto("/"); await expect(casa.getByText(/assistente passou|Conversa|luto/i).first()).toBeVisible(); await casa.goto(`/mensagens/${uid}`); await expect(casa.getByText("Perdi meu pai").last()).toBeVisible(); await casa.waitForTimeout(800);
  if (await casa.getByRole("button", { name: /Assumir/ }).isVisible()) await casa.getByRole("button", { name: /Assumir/ }).click();
  await dizer(casa, "Ana, sinto muito. Estou aqui com você."); await cli.reload(); await expect(cli.getByText("Ana, sinto muito. Estou aqui com você.").last()).toBeVisible();
  const antes = (await ctl("ia")).pedidos.length; await casaOffline(); await dizer(cli, "Obrigada pelo acolhimento."); expect((await ctl("ia")).pedidos.length, "com a casa atendendo, a assistente não responde por cima").toBe(antes);
  await casa.goto(`/mensagens/${uid}`); await casa.getByRole("button", { name: /Devolver/ }).click(); await semRecusas();
});
test("aba Assistente da casa num aparelho novo: continua a mesma conversa de Mensagens, com o histórico", async () => {
  const quantas = async () => (await um("select count(*)::int n from conversation_members a join conversation_members b using (conversation_id) where a.user_id=$1 and b.user_id=$2", [uid, dono])).n; expect(await quantas()).toBe(1);
  await casaOffline(); await ctl("ia", { fila: ["A casa atende de segunda a sábado."] }); await cli.goto(`/casa/${dono}`); await cli.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("assistant-conv:")) localStorage.removeItem(k); });
  await cli.getByRole("tab", { name: "Assistente" }).click(); await cli.getByPlaceholder(/./).last().fill("Quais dias vocês atendem?"); await cli.getByPlaceholder(/./).last().press("Enter"); await expect(cli.getByText("A casa atende de segunda a sábado.")).toBeVisible(); await expect(cli.getByText("Obrigada pelo acolhimento.")).toBeVisible();
  expect(await quantas()).toBe(1); await semRecusas();
});
test("teto da IA atingido: a IA não é chamada, a mensagem chega à casa, o dono é avisado, vê o gasto e aumenta o limite", async ({ browser }) => {
  test.skip(antiga("assistant-chat") || !(await um("select to_regclass('public.ai_spend') t")).t, "chega com a 0251 e as funções novas");
  const gasto = await um("select count(*)::int n, sum(cost_micro)::int c, count(*) filter (where cost_micro is null)::int abertas from ai_spend"); expect(gasto.n).toBeGreaterThan(0); expect(gasto.abertas).toBe(0); expect(gasto.c).toBeGreaterThan(0);
  await sql("insert into ai_spend(op,reserved_micro,cost_micro,closed_at) values ('assistente',1,14995000,now() - interval '25 hours')"); await sql("update ai_spend set created_at = date_trunc('month', now() at time zone 'utc') at time zone 'utc' where cost_micro=14995000"); await casaOffline();
  const ad = `dono${t}@x.test`, c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); await isolar(c); const adm = await c.newPage(); await cadastrar(adm, { nome: "Dono Plataforma", email: ad }); await aceitar(adm); await dispensarPalavra(adm); const da = (await um("select id from auth.users where email=$1", [ad])).id; await sql("insert into admins(user_id,is_owner) values ($1,true)", [da]);
  const antes = (await ctl("ia")).pedidos.length; await cli.goto(`/mensagens/${dono}`); await dizer(cli, "Vocês atendem no sábado?"); await expect(cli.getByText("A assistente está em pausa agora.", { exact: false })).toBeVisible(); expect((await ctl("ia")).pedidos.length).toBe(antes);
  expect((await um("select count(*)::int n from messages where text='Vocês atendem no sábado?'")).n).toBe(1); expect((await um("select count(*)::int n from notifications where user_id=$1 and text like '%enviou uma mensagem%'", [dono])).n).toBeGreaterThan(0); expect((await um("select count(*)::int n from notifications where user_id=$1 and text like '%teto do mês foi atingido%'", [da])).n).toBe(1);
  await adm.goto("/admin?s=assistente&c=orcamento-ia"); await expect(adm.getByRole("progressbar", { name: "Uso do teto do mês" })).toHaveAttribute("aria-valuenow", "100"); await expect(adm.getByText("Pedidos recusados no mês")).toBeVisible(); await adm.getByRole("textbox", { name: "Teto do mês (US$)" }).fill("20"); await adm.getByRole("textbox", { name: "Motivo da mudança dos limites" }).fill("movimento real"); await adm.getByRole("button", { name: "Salvar limites da IA" }).click(); await expect(adm.getByText("Limites da IA atualizados.")).toBeVisible();
  await ctl("ia", { fila: ["Atendemos sim, no sábado de manhã."] }); await dizer(cli, "E no sábado de manhã?"); await expect(cli.getByText("Atendemos sim, no sábado de manhã.").last()).toBeVisible(); await sql("delete from ai_spend where cost_micro=14995000"); await sql("delete from admins where user_id=$1", [da]); await c.close(); await semRecusas();
});
test("membro: convite por link, aceite, mensalidade gerada pela rotina e paga pela plataforma (4%)", async () => {
  await casa.goto("/painel/membros"); await casa.getByRole("button", { name: "Valor e dia padrão" }).click(); const d = casa.getByRole("dialog"); await d.getByRole("textbox").first().fill("5000"); await d.getByRole("button").last().click();
  await casa.getByRole("button", { name: "Convite", exact: true }).click(); const link = await casa.getByRole("textbox", { name: "Link do convite" }).inputValue();
  await cli.goto(new URL(link).pathname); await cli.getByRole("button", { name: /Aceitar|Entrar/ }).first().click(); await expect.poll(async () => (await um("select count(*)::int n from house_members where house_id=$1 and user_id=$2", [hid, uid])).n).toBe(1);
  await sql("update house_members set start_month = date_trunc('month', now() at time zone 'America/Sao_Paulo')::date, due_day = least(28, extract(day from (now() at time zone 'America/Sao_Paulo')))::int, monthly_cents = 5000 where house_id=$1 and user_id=$2", [hid, uid]); await ctl("rotinas");
  await cli.goto("/perfil?aba=mensalidades"); await expect(cli.getByText("R$ 50,00").first()).toBeVisible(); await cli.getByRole("button", { name: /Pagar/ }).first().click(); await pagar(cli); await expect(cli.getByRole("heading", { name: "Pagamento confirmado" })).toBeVisible();
  const p = await um("select p.gross_cents g, p.fee_cents f, p.status::text s, d.status::text ds from payments p join member_dues d on d.id=p.member_due_id where d.house_id=$1", [hid]); expect(p).toMatchObject({ g: 5000, f: 200, s: "confirmado" });
  await casa.goto("/painel/membros"); await expect(casa.getByText(/Ana Cliente/).first()).toBeVisible(); await expect(casa.getByText(/Em dia/).last()).toBeVisible(); await semRecusas();
});
test("equipe: convite, aceite, atende pela casa e perde o acesso na hora quando a casa remove", async () => {
  await casa.goto("/equipe"); await casa.getByPlaceholder("é o nome que o cliente vê").fill("Edu"); await casa.getByRole("button", { name: /Gerar|Convidar|Criar/ }).last().click(); const link = (await casa.getByText(/equipe\/convite\/[0-9a-f]+/).first().innerText()).match(/https?:\S+/)[0];
  await eq.goto(new URL(link).pathname); await eq.getByRole("button", { name: /Aceitar/ }).click(); await eq.waitForURL(/atendimento/);
  await eq.getByText("Ana Cliente").first().click(); await dizer(eq, "Oi, Ana! Aqui é o Edu, da casa."); await cli.goto(`/mensagens/${dono}`); await expect(cli.getByText("Oi, Ana! Aqui é o Edu, da casa.").last()).toBeVisible();
  await casa.goto("/equipe"); await casa.getByRole("button", { name: /Remover/ }).first().click(); await ultimo(casa); await expect.poll(async () => (await um("select count(*)::int n from house_staff where house_id=$1 and active", [hid]).catch(() => ({ n: -1 }))).n).toBeLessThanOrEqual(0); await eq.goto("/atendimento"); await expect(eq.getByText("Você não atende por nenhuma casa agora.", { exact: false })).toBeVisible(); await semRecusas();
});
test("destaque: compra por dia, casa aparece primeiro em Descobrir na cidade dela", async () => {
  await casa.goto("/destaques"); await casa.getByRole("checkbox").check(); await casa.getByRole("button", { name: "Contratar" }).click(); await casa.waitForTimeout(800); if (await casa.getByRole("button", { name: /cartão/ }).first().isVisible()) await casa.getByRole("button", { name: /cartão/ }).first().click(); await pagar(casa);
  await expect.poll(async () => (await um("select count(*)::int n from promotions where house_id=$1 and status::text in ('ativo','ativa','active')", [hid])).n).toBe(1); await cli.goto("/descobrir"); await expect(cli.getByText("Em destaque").first()).toBeVisible(); await semRecusas();
});
const abrirPedidos = async (item) => { await casa.goto("/planos?aba=cobrancas"); await casa.getByText("Pedidos e validações").click(); await casa.getByText(item).click(); };
test("destaque: devolve só os dias que não começaram (6 de 7) e sai do ar", async () => {
  await abrirPedidos("Destaque da casa · Cidade"); await casa.getByRole("button", { name: /reembolso|Cancelar/i }).last().click(); await casa.waitForTimeout(600); await casa.getByRole("button", { name: "Cancelar agora" }).or(casa.getByRole("dialog").getByRole("button")).last().click();
  await expect.poll(async () => (await estado()).estornos.filter((r) => r.amount === 17940).length, { timeout: 20_000 }).toBe(1); await semRecusas();
});
test("créditos: devolve as respostas não usadas (80 de 80)", async () => {
  await abrirPedidos("Compra de créditos: pacote de 80 respostas"); await casa.getByRole("button", { name: /reembolso|Cancelar/i }).last().click(); await ultimo(casa);
  await expect.poll(async () => (await estado()).estornos.filter((r) => r.amount === 1990).length, { timeout: 20_000 }).toBe(1); await semRecusas();
});
test("desiste do plano em 7 dias: devolução integral e volta ao Grátis", async () => {
  await abrirPedidos("Assinatura do plano: primeiro pagamento"); await casa.getByRole("button", { name: /reembolso|Cancelar/i }).last().click(); await ultimo(casa);
  await expect.poll(async () => (await um("select plan from houses where id=$1", [hid])).plan, { timeout: 20_000 }).toBe("gratis"); expect((await estado()).estornos.filter((r) => r.amount === 29990).length).toBe(1); await semRecusas();
  const l = await um("select coalesce(sum(amount_cents),0)::int n from platform_ledger_entries where house_id=$1 and entry_type::text in ('bruto','gross')", [hid]); console.log("livro da plataforma", l, await sql("select entry_type::text t, sum(amount_cents)::int v from platform_ledger_entries where house_id=$1 group by 1", [hid]));
});
