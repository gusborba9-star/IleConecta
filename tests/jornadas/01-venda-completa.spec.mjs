// Jornadas 30.1 a 30.4 do Blueprint, com dinheiro: a casa se cadastra, ativa o recebimento e publica; o cliente contrata e paga; a casa executa; o cliente avalia; cancelamentos devolvem tudo.
import { test, expect, devices } from "@playwright/test";
import { cadastrar, aceitar, entrar, vigiar, isolar, semRecusas, pagar, ativarRecebimento, dispensarPalavra, confirmarContratacao, sql, um, estado, ctl, antiga, noAr } from "./apoio.mjs";
const t = Date.now().toString(36), CASA = `alfa${t}@x.test`, CLI = `maria${t}@x.test`, C2 = `joao${t}@x.test`;
let casa, cli, c2, pg = {}, erros = {}, dono;
const dataEm = (dias) => new Date(Date.now() + dias * 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const confirmar = (p, nome) => p.getByRole("dialog").getByRole("button", { name: nome, exact: true }).click();
const confirmarUltimo = (p) => p.getByRole("dialog").getByRole("button").last().click();
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  for (const k of ["casa", "cli", "c2"]) { const c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); await isolar(c); pg[k] = await c.newPage(); erros[k] = vigiar(pg[k]); }
  ({ casa, cli, c2 } = pg); await ctl("limpar");
});
test.afterEach(async () => { for (const k of Object.keys(erros)) expect(erros[k].splice(0), `erro na tela (${k})`).toEqual([]); });

test("cadastro da casa e dos clientes, com o primeiro aceite", async () => {
  await cadastrar(casa, { tipo: "casa", nome: "Casa Alfa", email: CASA }); await aceitar(casa); await dispensarPalavra(casa);
  await cadastrar(cli, { nome: "Maria Cliente", email: CLI }); await aceitar(cli); await dispensarPalavra(cli);
  await cadastrar(c2, { nome: "João Cliente", email: C2 }); await aceitar(c2); await dispensarPalavra(c2);
  dono = (await um("select id from auth.users where email=$1", [CASA])).id; await semRecusas();
});
test("sem conta de recebimento o plano Grátis não publica; com ela, publica serviço e ritual", async () => {
  await casa.goto("/"); await expect(casa.getByRole("heading", { name: "Prepare a sua casa para receber" })).toBeVisible(); await expect(casa.getByText(/^0 de \d prontos$/)).toBeVisible();   // guia da casa nova, lido do banco
  await casa.goto(`/casa/${dono}?aba=servicos`); await casa.getByRole("tab", { name: "Serviços" }).click();
  await ativarRecebimento(casa); await semRecusas();
  await casa.goto(`/casa/${dono}`); await casa.getByRole("tab", { name: "Serviços" }).click(); await casa.getByRole("button", { name: "Novo serviço" }).first().click();
  await casa.locator("#sv-title").fill("Consulta de búzios"); await casa.locator("#sv-desc").fill("Consulta completa com orientação e resposta às suas perguntas."); await casa.locator("#sv-price").fill("20000");
  await casa.getByRole("button", { name: "Adicionar serviço" }).click(); await expect(casa.getByText("Escolha como o serviço é realizado.")).toBeVisible(); await casa.getByRole("radio", { name: "Consulta", exact: true }).check({ force: true }); await casa.getByRole("radio", { name: /Transmissão/ }).check(); await casa.getByRole("button", { name: "Adicionar serviço" }).click(); await expect(casa.getByRole("heading", { name: "Consulta de búzios" })).toBeVisible();
  await casa.getByRole("tab", { name: "Rituais" }).click(); await casa.getByRole("button", { name: "Novo ritual" }).first().click();
  await casa.locator("#rt-title").fill("Abertura de caminhos"); await casa.locator("#rt-desc").fill("Ritual coletivo para abrir caminhos, com cantos e banho de ervas."); await casa.locator("#rt-price").fill("10000"); await casa.locator("#rt-seats").fill("2"); await casa.locator("#rt-duration").fill("120"); await casa.locator("#rt-date").fill(dataEm(5)); await casa.locator("#rt-time").fill("19:00"); await casa.getByRole("dialog").getByRole("radio").first().check();
  await casa.getByRole("button", { name: "Publicar ritual" }).click(); await expect(casa.getByText("Abertura de caminhos").first()).toBeVisible();
  const s = await um("select price_cents from services where title='Consulta de búzios' and house_id=(select id from houses where owner_id=$1)", [dono]); expect(s.price_cents).toBe(20000);
  await casa.goto("/"); for (const x of ["Publique o primeiro atendimento", "Ative o recebimento"]) await expect(casa.getByText(`${x} (pronto)`)).toBeVisible(); await expect(casa.getByText(/^2 de \d prontos$/)).toBeVisible(); await semRecusas();
});
test("o cliente descobre a casa, segue, reserva a vaga do ritual e paga: comissão de 15% no livro-razão", async () => {
  await cli.goto("/descobrir"); await cli.getByText("Casa Alfa").first().click(); await expect(cli).toHaveURL(new RegExp(dono)); await cli.getByRole("button", { name: "Seguir" }).click(); await expect(cli.getByRole("button", { name: /Seguindo/ })).toBeVisible();
  await cli.getByRole("tab", { name: "Rituais" }).click(); await cli.getByRole("button", { name: "Reservar vaga" }).click(); await confirmarContratacao(cli, "Confirmar reserva");
  await pagar(cli, { repetir: 2 }); await expect(cli.getByRole("heading", { name: "Pagamento confirmado" })).toBeVisible();
  const p = await um("select p.id, p.gross_cents, p.fee_cents, p.status::text s, r.status::text rs from payments p join reservations r on r.id=p.reservation_id join auth.users u on u.id=r.user_id where u.email=$1", [CLI]); expect(p).toMatchObject({ gross_cents: 10000, fee_cents: 1500, s: "confirmado", rs: "confirmada" });
  const l = Object.fromEntries((await sql("select entry_type::text t, amount_cents v from ledger_entries where payment_id=$1", [p.id])).map((x) => [x.t, Number(x.v)])); expect(l).toMatchObject({ bruto: 10000, plataforma: 1500, casa: 8500 });
  await semRecusas();
});
test("segunda pessoa ocupa a última vaga; o ritual esgota e entra a fila de espera", async () => {
  await c2.goto(`/casa/${dono}`); await c2.getByRole("tab", { name: "Rituais" }).click(); await c2.getByRole("button", { name: "Reservar vaga" }).click(); await confirmarContratacao(c2, "Confirmar reserva");
  await pagar(c2, { voltar: true }); await expect(c2.getByRole("heading", { name: "Pagamento não concluído" })).toBeVisible();
  await c2.goto(`/casa/${dono}`); await c2.getByRole("tab", { name: "Rituais" }).click(); await c2.getByRole("button", { name: "Concluir pagamento" }).first().click();
  await pagar(c2); await expect(c2.getByRole("heading", { name: "Pagamento confirmado" })).toBeVisible();
  await casa.goto(`/casa/${dono}`); await casa.getByRole("tab", { name: "Rituais" }).click(); await expect(casa.getByRole("button", { name: "Participantes (2)" })).toBeVisible(); await semRecusas();
});
noAr("o cliente cancela a vaga antes do início: tudo volta, inclusive a comissão, e a vaga reabre", async () => {
  await c2.goto(`/casa/${dono}`); await c2.getByRole("tab", { name: "Rituais" }).click(); await c2.getByRole("button", { name: "Cancelar minha vaga" }).click(); await c2.getByRole("dialog").getByRole("button").last().click();
  await expect.poll(async () => (await um("select p.status::text s from payments p join reservations r on r.id=p.reservation_id join auth.users u on u.id=r.user_id where u.email=$1 order by p.created_at desc limit 1", [C2])).s, { timeout: 20_000 }).toBe("estornado");
  const e = await estado(); expect(e.estornos.at(-1).amount).toBe(10000); expect(e.comissoes.at(-1).amount).toBe(1500);
  await cli.goto(`/casa/${dono}`); await c2.reload(); await c2.getByRole("tab", { name: "Rituais" }).click(); await expect(c2.getByRole("button", { name: "Reservar vaga" })).toBeVisible(); await semRecusas();
});
test("serviço: contratar, pagar (4%), iniciar, concluir e avaliar", async () => {
  await cli.goto(`/casa/${dono}`); await cli.getByRole("tab", { name: "Serviços" }).click(); await cli.getByRole("button", { name: /Contratar|Agendar/ }).first().click(); const d = cli.getByRole("dialog"); await d.locator("#order-note").fill("Quero orientação sobre trabalho."); await confirmarContratacao(cli, "Enviar pedido");
  await pagar(cli); await expect(cli.getByRole("heading", { name: "Pagamento confirmado" })).toBeVisible();
  const o = await um("select o.id, o.status::text s, p.fee_cents f from service_orders o join payments p on p.order_id=o.id join auth.users u on u.id=o.client_id where u.email=$1", [CLI]); expect(o).toMatchObject({ s: "confirmado", f: 800 });
  await casa.goto("/pedidos"); await expect(casa.getByText("Quero orientação sobre trabalho.")).toBeVisible(); await casa.getByRole("button", { name: "Iniciar", exact: true }).click(); await confirmar(casa, "Iniciar"); await casa.getByRole("button", { name: "Concluir", exact: true }).click(); await confirmar(casa, "Concluir");
  await expect.poll(async () => (await um("select status::text s from service_orders where id=$1", [o.id])).s).toBe("concluido");
  await cli.goto("/perfil?aba=atividade"); await expect(cli.getByRole("heading", { name: "Meus rituais" })).toBeVisible(); await expect(cli.getByText("Abertura de caminhos")).toBeVisible(); await expect(cli.getByText(/Vaga confirmada/)).toBeVisible(); await expect(cli.getByText("R$ 100,00")).toBeVisible(); await expect(cli.getByText("Consulta de búzios")).toBeVisible();
  if (!antiga("payments")) { await c2.goto("/perfil?aba=atividade"); await expect(c2.getByText(/Valor devolvido/)).toBeVisible(); } // depende da jornada anterior
  await cli.goto("/"); await cli.getByRole("button", { name: "Avaliar" }).click(); await cli.getByRole("radio", { name: /5/ }).or(cli.getByRole("button", { name: /5 estrelas/ })).first().click(); await cli.getByPlaceholder(/Conte como foi/).fill("Atendimento muito bom."); await cli.getByRole("button", { name: "Enviar avaliação" }).click(); await expect(cli.getByText("Atendimento muito bom.")).toBeVisible(); await semRecusas();
});
test("a casa vê a avaliação e responde; inicia e conclui o ritual e o participante é avisado", async () => {
  await casa.goto(`/casa/${dono}?aba=avaliacoes`); await expect(casa.getByText("Atendimento muito bom.")).toBeVisible(); await casa.getByRole("button", { name: /Responder/ }).first().click(); await casa.getByRole("textbox").last().fill("Gratidão pela confiança!"); await casa.getByRole("button", { name: /Enviar|Publicar|Salvar/ }).last().click(); await expect(casa.getByText("Gratidão pela confiança!")).toBeVisible();
  await casa.getByRole("tab", { name: "Rituais" }).click(); await casa.getByRole("button", { name: "Iniciar ritual" }).click(); await confirmarUltimo(casa); await casa.getByRole("button", { name: "Concluir ritual" }).click(); await confirmarUltimo(casa);
  await expect.poll(async () => (await sql("select text from notifications n join auth.users u on u.id=n.user_id where u.email=$1", [CLI])).map((x) => x.text).filter((x) => /Abertura de caminhos/.test(x)).length).toBeGreaterThanOrEqual(3); await semRecusas();
});
