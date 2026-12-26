// A assinatura ao longo do tempo: sobe de plano pagando só a diferença, compra e reduz vaga, agenda e desfaz descida, cartão automático (recusa e sucesso) e cancelamento.
import { test, expect, devices } from "@playwright/test";
import { cadastrar, aceitar, vigiar, isolar, semRecusas, pagar, dispensarPalavra, sql, um, ctl, estado, noArCartao } from "./apoio.mjs";
const t = Date.now().toString(36), CASA = `ciclo${t}@x.test`;
let casa, hid, erros;
const tempo = (q) => sql(`set session_replication_role = replica; ${q.replaceAll("$1", `'${hid}'`)}; set session_replication_role = origin`);
const plano = async () => (await um("select plan from houses where id=$1", [hid])).plan;
const mudar = async () => { await casa.goto("/planos?aba=mudar"); await expect(casa.getByRole("button", { name: /este plano/ }).first()).toBeVisible(); };
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => { const c = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175" }); c.setDefaultTimeout(12_000); await isolar(c); casa = await c.newPage(); erros = vigiar(casa); await ctl("limpar"); });
test.afterEach(() => { expect(erros.splice(0)).toEqual([]); });

test("assina o Essencial; nos 7 dias a subida fica fechada, com o motivo", async () => {
  await cadastrar(casa, { tipo: "casa", nome: `Casa Ciclo ${t}`, email: CASA, cidade: "Belém", uf: "PA" }); await aceitar(casa); await dispensarPalavra(casa); hid = (await um("select h.id from houses h join auth.users u on u.id=h.owner_id where u.email=$1", [CASA])).id;
  await mudar(); await casa.getByRole("button", { name: "Assinar este plano" }).first().click(); await casa.getByLabel("CPF ou CNPJ da casa").fill("52998224725"); await casa.getByRole("button", { name: "Pagar com cartão" }).click(); await pagar(casa); await expect.poll(plano).toBe("base");
  await mudar(); await casa.getByRole("button", { name: /Fazer upgrade/ }).last().click(); await expect(casa.getByRole("region", { name: "Trocar de plano" })).toContainText(/7 dias|reembolso/); await semRecusas();
});
test("sobe para o Premium pagando só os dias que faltam; o vencimento não muda", async () => {
  await tempo("update platform_charges set paid_at = paid_at - interval '10 days', created_at = created_at - interval '10 days', due_date = due_date - 10 where house_id=$1; update house_billing_plan set started_on = started_on - 10, billing_day = least(28, extract(day from (now() at time zone 'America/Sao_Paulo')::date - 10))::int where house_id=$1");
  await mudar(); await casa.getByRole("button", { name: /Fazer upgrade/ }).last().click(); const r = casa.getByRole("region", { name: "Trocar de plano" }); await expect(r).toContainText(/só a diferença dos/); const dias = Number((await r.innerText()).match(/diferença dos\s+(\d+) dias/)[1]); expect(dias).toBeGreaterThan(15); expect(dias).toBeLessThan(23);
  await r.getByRole("button", { name: "Pagar com cartão" }).click(); const s = await pagar(casa, { repetir: 2 }); expect(s.amount_total).toBeGreaterThan(Math.floor(21000 * dias / 31) - 5); expect(s.amount_total).toBeLessThan(Math.ceil(21000 * dias / 28) + 5); await expect.poll(plano).toBe("maximo"); await semRecusas();
});
test("vaga extra: paga o proporcional, usa, agenda a redução e desfaz", async () => {
  await casa.goto("/equipe"); await casa.getByRole("button", { name: "Contratar com cartão" }).click(); const s = await pagar(casa); expect(s.amount_total).toBeLessThan(3990);
  await casa.goto("/equipe"); await expect(casa.getByText("2 no total")).toBeVisible(); await casa.getByRole("button", { name: "Reduzir", exact: true }).click(); await casa.getByRole("dialog").getByRole("button", { name: "Reduzir na renovação" }).click(); await expect(casa.getByText(/Redução agendada: a casa/)).toBeVisible();
  await casa.getByRole("button", { name: "Desfazer redução" }).click(); await expect(casa.getByText(/Redução agendada: a casa/)).toHaveCount(0); await semRecusas();
});
test("descer de plano vale na renovação e pode ser desfeito", async () => {
  await mudar(); await casa.getByRole("button", { name: "Passar para este plano na renovação" }).last().click(); await casa.getByRole("button", { name: "Agendar a troca" }).click(); const ag = casa.getByRole("button", { name: /^Agendado para/ }); await expect(ag).toBeVisible(); expect(await plano()).toBe("maximo"); await ag.click(); await expect(casa.getByText(/Troca agendada: você mantém/)).toBeVisible();
  await casa.getByRole("button", { name: "Desfazer a troca" }).click(); await expect(casa.getByText("Troca de plano desfeita.")).toBeVisible(); await expect(ag).toHaveCount(0); await semRecusas();
});
noArCartao("cartão automático: autoriza, a recusa não cobra nem suspende, e a nova tentativa cobra uma vez", async () => {
  await casa.goto("/planos?aba=cobrancas"); await casa.getByRole("checkbox", { name: /autoriz/i }).check(); await casa.getByRole("button", { name: "Cadastrar cartão" }).click(); await pagar(casa); await casa.goto("/planos?aba=cobrancas"); await expect(casa.getByText("Ligada", { exact: true })).toBeVisible();
  await tempo("update house_billing_plan set started_on = started_on - 25, billing_day = least(28, extract(day from (now() at time zone 'America/Sao_Paulo')::date))::int where house_id=$1; update platform_charges set due_date = due_date - 25, period_start = period_start - 25, paid_at = paid_at - interval '25 days', idempotency_key = idempotency_key || ':antiga' where house_id=$1 and status='paga'");
  await sql("select platform_billing_tick()"); const aberta = await um("select id, amount_cents::int a, due_date::text d, (now() at time zone 'America/Sao_Paulo')::date::text hoje from platform_charges where house_id=$1 and kind='plan' and status='aberta' order by due_date limit 1", [hid]); expect(aberta, "a rotina gerou a mensalidade").toBeTruthy(); expect(aberta.a).toBe(29990);
  await tempo(`update platform_charges set due_date = (now() at time zone 'America/Sao_Paulo')::date where id='${aberta.id}'`);
  await ctl("cartao", { recusar: true }); expect((await ctl("rotina", { job: "platform-billing-sweep" })).status).toBe(200); expect((await um("select status::text s from platform_charges where id=$1", [aberta.id])).s).not.toBe("paga"); await casa.reload(); await expect(casa.getByText(/recus/i).first()).toBeVisible();
  await ctl("cartao", { recusar: false }); await tempo("update platform_auto_attempts set created_at = created_at - interval '1 day', updated_at = updated_at - interval '1 day' where charge_id in (select id from platform_charges where house_id=$1); update platform_charges set due_date = due_date - 1 where status in ('aberta','vencida') and kind='plan' and house_id=$1; update house_card_on_file set saved_on = saved_on - 2 where house_id=$1"); await ctl("rotina", { job: "platform-billing-sweep" }); await ctl("rotina", { job: "platform-billing-sweep" });
  expect((await um("select status::text s from platform_charges where id=$1", [aberta.id])).s).toBe("paga"); expect((await estado()).sessoes.filter((x) => x.auto && x.meta?.charge_id === aberta.id)).toHaveLength(1); await semRecusas();
});
test("cancela para o vencimento, desfaz, e depois cancela na hora: volta ao Grátis sem nova cobrança", async () => {
  await casa.goto("/planos"); const abre = async () => { await casa.getByRole("button", { name: "Cancelar assinatura" }).click(); await casa.getByRole("button", { name: "Sim, continuar" }).click(); };
  await abre(); await casa.getByRole("button", { name: "Agendar cancelamento" }).click(); const desf = casa.getByRole("button", { name: "Desfazer cancelamento" }); await expect(desf).toBeVisible(); await desf.click(); await expect(desf).toHaveCount(0);
  await abre(); await casa.getByRole("radio", { name: /agora/i }).click(); await casa.getByRole("button", { name: "Cancelar agora" }).click(); await casa.getByRole("button", { name: "Confirmar cancelamento imediato" }).click(); await expect.poll(plano).toBe("gratis");
  await sql("select platform_billing_tick()"); expect((await um("select count(*)::int n from platform_charges where house_id=$1 and status in ('aberta','vencida')", [hid])).n).toBe(0); await casa.waitForURL((u) => u.pathname === "/"); await expect(casa.getByText(/Grátis/).first()).toBeVisible(); await semRecusas();
});
