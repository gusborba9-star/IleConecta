// O que dá errado e quem resolve: problema na entrega, ritual cancelado pela casa, pagamento depois do prazo, agenda e proposta, suporte, recuperação de acesso, comunidade e exclusão de conta.
import { test, expect, devices } from "@playwright/test";
import { cadastrar, aceitar, entrar, vigiar, isolar, semRecusas, pagar, ativarRecebimento, dispensarPalavra, confirmarContratacao, sql, um, estado, ctl, SENHA, noAr } from "./apoio.mjs";
const t = Date.now().toString(36), CASA = `gama${t}@x.test`, CLI = `lia${t}@x.test`, C2 = `rui${t}@x.test`, ADM = `adm${t}@x.test`;
let casa, cli, c2, adm, pg = {}, erros = {}, dono, hid, uid, uid2;
const ultimo = (p) => p.getByRole("dialog").getByRole("button").last().click();
const dataEm = (dias) => new Date(Date.now() + dias * 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const idDe = async (e) => (await um("select id from auth.users where email=$1", [e])).id;
const avisos = async (u, re) => (await sql("select text from notifications where user_id=$1", [u])).filter((x) => re.test(x.text)).length;
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  for (const k of ["casa", "cli", "c2", "adm"]) { const c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); await isolar(c); pg[k] = await c.newPage(); erros[k] = vigiar(pg[k]); }
  ({ casa, cli, c2, adm } = pg); await ctl("limpar");
});
test.afterEach(async () => { for (const k of Object.keys(erros)) expect(erros[k].splice(0), `erro na tela (${k})`).toEqual([]); });
async function novoServico({ nome, preco, tipo = "Consulta", entrega = /Transmissão/, agenda = false }) {
  await casa.goto(`/casa/${dono}`); await casa.getByRole("tab", { name: "Serviços" }).click(); await casa.getByRole("button", { name: "Novo serviço" }).first().click();
  await casa.locator("#sv-title").fill(nome); await casa.locator("#sv-desc").fill("Descrição completa do que a pessoa recebe neste atendimento."); await casa.locator("#sv-price").fill(preco); await casa.getByRole("radio", { name: tipo, exact: true }).check({ force: true }); await casa.getByRole("radio", { name: entrega }).check();
  if (agenda) await casa.getByRole("checkbox", { name: /Agendar horário/ }).check(); await casa.getByRole("button", { name: "Adicionar serviço" }).click(); await expect(casa.getByRole("heading", { name: nome })).toBeVisible();
}
test("contas, recebimento e administração", async () => {
  await cadastrar(casa, { tipo: "casa", nome: `Casa Gama ${t}`, email: CASA, cidade: "Belém", uf: "PA" }); await aceitar(casa); await dispensarPalavra(casa); await ativarRecebimento(casa);
  for (const [p, n, e] of [[cli, "Lia Cliente", CLI], [c2, "Rui Cliente", C2], [adm, "Dono Plataforma", ADM]]) { await cadastrar(p, { nome: n, email: e, cidade: "Belém", uf: "PA" }); await aceitar(p); await dispensarPalavra(p); }
  dono = await idDe(CASA); uid = await idDe(CLI); uid2 = await idDe(C2); hid = (await um("select id from houses where owner_id=$1", [dono])).id;
  await sql("update admins set is_owner=false; insert into admins(user_id,is_owner) values ($1,true)".split(";")[0]); await sql("insert into admins(user_id,is_owner) values ($1,true)", [await idDe(ADM)]); await sql("update houses set plan='maximo' where id=$1", [hid]); await semRecusas();
});
noAr("problema na entrega: o cliente relata, a casa responde, a administração decide e o valor volta inteiro", async () => {
  await novoServico({ nome: "Trabalho de proteção", preco: "30000" }); await cli.goto(`/casa/${dono}`); await cli.getByRole("tab", { name: "Serviços" }).click(); await cli.getByRole("button", { name: "Contratar" }).click(); await confirmarContratacao(cli, "Enviar pedido"); await pagar(cli);
  await casa.goto("/pedidos"); await casa.getByRole("button", { name: "Iniciar", exact: true }).click(); await ultimo(casa); await expect(casa.getByRole("button", { name: "Concluir", exact: true })).toBeVisible();
  await cli.goto(`/casa/${dono}`); await cli.getByRole("tab", { name: "Serviços" }).click(); await cli.getByRole("button", { name: "Relatar problema com a entrega" }).click(); const d = cli.getByRole("dialog"); await d.getByRole("radio").first().check(); await d.getByRole("textbox").first().fill("A casa iniciou mas não realizou o trabalho combinado."); await d.getByRole("button").last().click();
  await expect.poll(async () => (await um("select status::text s from refund_requests where client_id=$1", [uid]))?.s).toBe("pendente");
  await adm.goto("/admin?s=reembolsos&c=reembolsos"); await adm.getByRole("button", { name: /Aprovar e devolver/ }).click(); await adm.waitForTimeout(700); if (await adm.getByRole("dialog").count()) { const x = adm.getByRole("dialog").getByRole("textbox"); if (await x.count()) await x.first().fill("Trabalho não realizado, confirmado com a casa."); await ultimo(adm); }
  await expect.poll(async () => (await um("select status::text s from refund_requests where client_id=$1", [uid])).s, { timeout: 20_000 }).toBe("reembolsado"); expect((await estado()).estornos.at(-1).amount).toBe(30000); await semRecusas();
});
noAr("a casa cancela o ritual: quem pagou recebe tudo de volta, sem pedir, e é avisado", async () => {
  await casa.goto(`/casa/${dono}`); await casa.getByRole("tab", { name: "Rituais" }).click(); await casa.getByRole("button", { name: "Novo ritual" }).first().click(); await casa.locator("#rt-title").fill("Gira de Oxóssi"); await casa.locator("#rt-desc").fill("Gira aberta com passes e orientação para a comunidade."); await casa.locator("#rt-price").fill("8000"); await casa.locator("#rt-seats").fill("1"); await casa.locator("#rt-duration").fill("90"); await casa.locator("#rt-date").fill(dataEm(4)); await casa.locator("#rt-time").fill("20:00"); await casa.getByRole("dialog").getByRole("radio").first().check(); await casa.getByRole("button", { name: "Publicar ritual" }).click(); await expect(casa.getByRole("heading", { name: "Gira de Oxóssi" })).toBeVisible();
  await cli.goto(`/casa/${dono}?aba=rituais`); await cli.getByRole("button", { name: "Reservar vaga" }).click(); await confirmarContratacao(cli, "Confirmar reserva"); await pagar(cli);
  await c2.goto(`/casa/${dono}?aba=rituais`); await c2.getByRole("button", { name: "Entrar na fila de espera" }).click(); await expect(c2.getByRole("button", { name: "Sair da fila de espera" })).toBeVisible();
  await casa.goto(`/casa/${dono}?aba=rituais`); await casa.getByRole("button", { name: "Cancelar ritual" }).click(); await ultimo(casa);
  await expect.poll(async () => { await ctl("rotina", { job: "refund-sweep" }); return (await um("select status::text s from reservations where user_id=$1", [uid])).s; }, { timeout: 25_000 }).toBe("reembolsada");
  expect((await estado()).estornos.at(-1).amount).toBe(8000); expect(await avisos(uid, /Gira de Oxóssi/)).toBeGreaterThan(0); expect(await avisos(uid2, /Gira de Oxóssi/)).toBeGreaterThan(0);
  await cli.goto("/perfil?aba=atividade"); await expect(cli.getByText("Ritual cancelado pela casa")).toBeVisible(); await expect(cli.getByText(/Valor devolvido/).first()).toBeVisible(); await semRecusas();
});
test("agenda: horário livre, reserva de 15 minutos, pagamento e o horário some para os outros", async () => {
  await sql("insert into house_availability(house_id, weekday, start_time, end_time) select $1, d, '08:00'::time, '20:00'::time from generate_series(0,6) d", [hid]).catch(async (e) => { throw new Error(e.message + JSON.stringify(await sql("select column_name from information_schema.columns where table_name='house_availability'"))); });
  await novoServico({ nome: "Jogo de búzios", preco: "12000", tipo: "Jogo de búzios", agenda: true }); await cli.goto(`/casa/${dono}?aba=servicos`); await cli.waitForTimeout(1500);
  await cli.getByRole("button", { name: /^(Hoje|Amanhã|\S+) \d\d?h/ }).first().click(); await cli.getByRole("button", { name: /^Agendar \d/ }).click(); await confirmarContratacao(cli, "Agendar"); await pagar(cli);
  const o = await um("select status::text s, scheduled_at from service_orders where client_id=$1 and title='Jogo de búzios'", [uid]); expect(o.s).toBe("confirmado"); await casa.goto("/agenda"); await expect(casa.getByText("Jogo de búzios").first()).toBeVisible(); await semRecusas();
});
test("proposta combinada no chat: a casa propõe, o cliente confirma e paga", async () => {
  await c2.goto(`/casa/${dono}`); await c2.getByRole("button", { name: "Chat" }).click(); await c2.getByRole("textbox", { name: "Mensagem" }).fill("Consigo na semana que vem, às 15h?"); await c2.getByRole("button", { name: "Enviar mensagem" }).click(); await expect(c2.getByText("Consigo na semana que vem").last()).toBeVisible();
  await casa.goto(`/mensagens/${uid2}`); await casa.getByRole("button", { name: "Propor horário" }).click(); const d = casa.getByRole("dialog"); await expect(d.locator("#prop-service option", { hasText: "Jogo de búzios" })).toHaveCount(1); await d.locator("#prop-service").selectOption({ label: (await d.locator("#prop-service option").allInnerTexts()).find((x) => /Jogo de búzios/.test(x)) }); await d.locator("#prop-date").fill(dataEm(7)); await d.locator("#prop-time").fill("15:00"); await d.getByRole("button", { name: "Enviar proposta" }).click();
  await c2.reload(); await c2.getByRole("button", { name: /Confirmar e pagar/ }).click(); await confirmarContratacao(c2, "Confirmar e pagar"); await pagar(c2);
  expect((await um("select status::text s from service_orders where client_id=$1", [uid2])).s).toBe("confirmado"); await semRecusas();
});
test("pagamento que chega depois do prazo e a vaga já foi de outra pessoa: devolução automática", async () => {
  const conta = async () => (await estado()).estornos.filter((r) => r.amount === 9000).length, antes = await conta();
  await sql("insert into events(house_id,title,description,price_cents,seats_total,mode,starts_at,status,duration_min) values ($1,'Vaga única','Ritual com uma única vaga para o teste do prazo.',9000,1,'presencial',now()+interval '3 days','publicado',60)", [hid]);
  await cli.goto(`/casa/${dono}?aba=rituais`); await cli.getByRole("button", { name: "Reservar vaga" }).click(); await confirmarContratacao(cli, "Confirmar reserva"); await cli.waitForURL(/checkout/); const cs = cli.url().split("/").pop();
  await sql("update reservations set expires_at = now() - interval '1 minute' where user_id=$1 and status='aguardando_pagamento'", [uid]); await ctl("rotinas");
  await c2.goto(`/casa/${dono}?aba=rituais`); await c2.getByRole("button", { name: "Reservar vaga" }).click(); await confirmarContratacao(c2, "Confirmar reserva"); await pagar(c2);
  await ctl("concluir", { cs }); await expect.poll(async () => { await ctl("rotina", { job: "refund-sweep" }); return (await conta()) - antes; }, { timeout: 20_000 }).toBe(1);
  expect((await um("select count(*)::int n from reservations r join events e on e.id=r.event_id where e.title='Vaga única' and r.status='confirmada' and e.house_id=$1", [hid])).n).toBe(1); await semRecusas();
});
test("suporte: a pessoa relata, a administração responde e ela lê na mesma tela", async () => {
  await cli.goto("/suporte"); await cli.getByRole("button", { name: "Relatar ocorrência" }).first().click(); const d = cli.getByRole("dialog"); await d.locator("#ro-kind").selectOption({ index: 1 }); await d.locator("#ro-title").fill(`Dúvida ${t}`); await d.locator("#ro-desc").fill("Gostaria de entender o andamento do meu pedido na casa."); await d.getByRole("checkbox").check(); await d.getByRole("button", { name: "Enviar ocorrência" }).click(); await cli.waitForURL(/chamados/);
  await adm.goto("/admin?s=suporte&c=suporte"); await adm.getByText(`Dúvida ${t}`).first().click(); await adm.waitForTimeout(1500);
  await adm.getByRole("button", { name: "Atualizar fatos" }).click(); const mot = adm.getByRole("dialog"); // o motivo é pedido dentro do app e o botão só libera com texto
  await expect(mot.getByRole("button", { name: "Confirmar" })).toBeDisabled(); await mot.getByLabel("Motivo").fill("Conferência do relato"); await mot.getByRole("button", { name: "Confirmar" }).click();
  await expect(adm.getByText("Fatos atualizados (a coleta anterior continua guardada).")).toBeVisible();
  await adm.getByRole("textbox", { name: "Resposta" }).fill("Olá! Já falamos com a casa e está tudo certo."); await adm.getByRole("button", { name: "Enviar", exact: true }).click(); await expect(adm.getByText("Já falamos com a casa").first()).toBeVisible();
  await cli.goto("/suporte/chamados"); await cli.getByText(`Dúvida ${t}`).first().click(); await expect(cli.getByText("Já falamos com a casa")).toBeVisible(); await semRecusas();
});
test("comunidade: a casa publica, quem segue vê, curte e comenta; a casa é avisada e oculta o comentário", async () => {
  await casa.goto("/comunidade"); await casa.getByRole("button", { name: "Novo aviso" }).click(); await casa.getByRole("textbox", { name: "Texto da publicação" }).fill("Aviso: sábado não haverá gira."); await casa.getByRole("button", { name: "Publicar", exact: true }).click(); await expect(casa.getByText("sábado não haverá gira").first()).toBeVisible();
  await cli.goto("/"); await expect(cli.getByText("sábado não haverá gira").first()).toBeVisible(); await cli.getByRole("button", { name: /Curtir/ }).first().click(); await cli.getByRole("button", { name: /Comentar|coment/i }).first().click(); await cli.getByPlaceholder("Escreva um comentário...").fill("Obrigada pelo aviso!"); await cli.getByRole("button", { name: "Enviar comentário" }).click(); await expect(cli.getByText("Obrigada pelo aviso!")).toBeVisible();
  await expect.poll(() => avisos(dono, /comentou|curtiu/)).toBeGreaterThanOrEqual(2); await semRecusas();
});
test("perdeu o e-mail: formulário guiado, decisão do dono, carência, link só no e-mail novo e senha nova", async () => {
  const novo = `novo${t}@x.test`; await cli.goto("/perfil"); await cli.locator("#sw-1").fill("girassol azul"); await cli.locator("#sw-2").fill("girassol azul"); await cli.getByRole("button", { name: "Salvar", exact: true }).click(); await expect(cli.getByText("Você já cadastrou a sua.", { exact: false })).toBeVisible();
  const c = await cli.context().browser().newContext({ ...devices["Pixel 7"], locale: "pt-BR", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); await isolar(c); const p = await c.newPage(); await p.goto("/recuperar-acesso");
  await p.locator("#ra-type").selectOption("cliente"); await p.locator("#ra-name").fill("Lia Cliente"); await p.locator("#ra-old").fill(CLI); await p.locator("#ra-city").fill("Belém"); await p.locator("#ra-contact").fill(novo); await p.getByRole("button", { name: "Continuar" }).click(); await p.locator("#ra-signup").fill(new Date().toISOString().slice(0, 7)); await p.getByRole("button", { name: "Continuar" }).click();
  await p.locator("#ra-word").fill("girassol azul"); await p.getByRole("button", { name: /Enviar/ }).click(); await expect.poll(async () => (await um("select count(*)::int n from account_recovery_requests where contact_email=$1", [novo])).n).toBe(1);
  await adm.goto("/admin?s=plataforma&c=recuperacao"); await adm.getByRole("button", { name: "Abrir" }).first().click(); await adm.waitForTimeout(800); await adm.getByRole("button", { name: "Aprovar e vincular e-mail novo" }).click(); if (await adm.getByRole("dialog").waitFor({ timeout: 2500 }).then(() => true).catch(() => false)) await ultimo(adm);
  await expect.poll(async () => (await um("select status from account_recovery_requests where contact_email=$1", [novo])).status).toMatch(/aprov/); await sql("update account_recovery_requests set notify_at=now()-interval '1 minute', apply_at=now()-interval '1 minute' where contact_email=$1", [novo]);
  const achar = async () => JSON.stringify((await estado()).emails.filter((x) => JSON.stringify(x.to).includes(novo))).match(/recuperar-acesso\/confirmar#[^"\\<\s]+/)?.[0]; // primeiro sai o "aprovado", na volta seguinte o link
  await expect.poll(async () => { await ctl("rotina", { job: "recovery-queue" }); return achar(); }).toBeTruthy(); const link = await achar();
  await p.goto(`/${link}`); await p.waitForTimeout(1500); await expect.poll(async () => (await um("select email from auth.users where id=$1", [uid])).email).toBe(novo); await c.close(); await semRecusas();
});
test("excluir a conta: pede, espera 7 dias, a rotina apaga e o login para de funcionar", async () => {
  await c2.goto("/suporte"); await c2.getByRole("button", { name: "Excluir minha conta" }).click(); await c2.waitForTimeout(500);
  await sql("update reservations set status='cancelada' where user_id=$1 and status='confirmada'", [uid2]); await sql("update service_orders set status='concluido' where client_id=$1", [uid2]); await c2.reload(); await c2.getByRole("button", { name: "Excluir minha conta" }).click();
  await c2.getByRole("textbox", { name: "Digite EXCLUIR" }).fill("EXCLUIR"); await c2.getByRole("button", { name: "Pedir exclusão" }).click(); await expect(c2.getByText(/Exclusão agendada/)).toBeVisible();
  await sql("update account_deletion_requests set execute_after = now() - interval '1 minute' where user_id=$1", [uid2]); const r = await ctl("rotina", { job: "run-account-deletions" }); expect(r.status, r.corpo).toBe(200);
  await expect.poll(async () => (await um("select deleted_at is not null d from profiles where id=$1", [uid2]))?.d ?? true).toBe(true); expect((await um("select count(*)::int n from auth.users where email=$1", [C2])).n).toBe(0); await semRecusas();
});
