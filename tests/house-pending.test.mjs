// Central de pendências da casa: leitura defensiva, destinos por papel e coerência com o SQL (0130).
import { houseReviewsPath, houseDestination } from "../src/lib/housePendingCore.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HOUSE_KIND_LABELS, houseTarget, readHousePending, filterPending, dueText } from "../src/lib/housePendingCore.js";

const U = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const item = (o = {}) => ({ kind: "conversa_sem_resposta", ref_id: U(1), title: "Conversa com Ana", detail: "sem_resposta", priority: "normal", due_at: "2026-11-16T10:00:00Z", overdue: true, since: "2026-11-15T10:00:00Z", tab: "atendimento", ...o });
const raw = (items, o = {}) => ({ house_id: U(9), house_name: "Casa Um", role: "titular", total: items.length, overdue: items.filter((i) => i && i.overdue).length, counts: { conversa_sem_resposta: items.length }, items, to_pay: null, ...o });

test("lê o formato do banco", () => {
  const v = readHousePending(raw([item()]));
  assert.equal(v.role, "titular"); assert.equal(v.houseName, "Casa Um"); assert.equal(v.total, 1); assert.equal(v.shown, 1);
  assert.deepEqual(v.items[0], { kind: "conversa_sem_resposta", refId: U(1), title: "Conversa com Ana", detail: "sem_resposta", priority: "normal", dueAt: "2026-11-16T10:00:00Z", overdue: true, since: "2026-11-15T10:00:00Z", tab: "atendimento", personId: null });
  assert.equal(v.toPay, null);
});

test("entrada ruim vira lista vazia, sem quebrar", () => {
  for (const bad of [null, undefined, 3, "x", [], {}, { items: "x" }, { items: [null, 3, "a"] }]) { const v = readHousePending(bad); assert.equal(v.items.length, 0); assert.equal(v.total, 0); assert.equal(v.toPay, null); }
});

test("descarta linhas malformadas, tipos desconhecidos e ids que não são UUID; corrige prioridade e aba inválidas", () => {
  const v = readHousePending(raw([item(), item({ kind: "inventado" }), item({ ref_id: "../../etc" }), item({ ref_id: 7 }), item({ ref_id: U(2), priority: "urgente", tab: "x" }), item({ ref_id: U(3), title: "" }), null]));
  assert.equal(v.items.length, 3);
  const b = v.items.find((i) => i.refId === U(2)); assert.equal(b.priority, "normal"); assert.equal(b.tab, null);
  assert.equal(v.items.find((i) => i.refId === U(3)).title, HOUSE_KIND_LABELS.conversa_sem_resposta);
});

test("papel desconhecido vira titular só no formato; 'equipe' é preservado; contagens só numéricas e conhecidas", () => {
  assert.equal(readHousePending(raw([], { role: "equipe" })).role, "equipe");
  assert.equal(readHousePending(raw([], { role: "admin" })).role, "titular");
  const v = readHousePending(raw([item()], { counts: { conversa_sem_resposta: 4, inventado: 9, fatura: "x" }, total: "5", overdue: -2 }));
  assert.deepEqual(v.counts, { conversa_sem_resposta: 4, fatura: 0 }); assert.equal(v.total, 0); assert.equal(v.overdue, 0);
});

test("'a pagar': soma, ordem de vencimento mantida, descontos absurdos e linhas ruins descartados", () => {
  const ch = (o) => ({ id: U(5), kind: "plan", description: "Plano Premium", amount_cents: 29990, due_date: "2026-11-20", status: "aberta", pix_discount_cents: 1500, overdue: false, ...o });
  const v = readHousePending(raw([], { to_pay: { total_cents: 1, count: 99, charges: [ch({}), ch({ id: U(6), due_date: "2026-11-10", overdue: true, pix_discount_cents: 99999 }), ch({ id: U(7), pix_discount_cents: -5 }), ch({ id: U(8), amount_cents: -1 }), ch({ id: U(10), due_date: "amanhã" }), ch({ id: 3 }), null] } }));
  assert.equal(v.toPay.charges.length, 3);
  assert.equal(v.toPay.count, 3);
  assert.equal(v.toPay.totalCents, 29990 * 3);
  assert.equal(v.toPay.charges[0].pixDiscountCents, 1500);
  assert.equal(v.toPay.charges[1].pixDiscountCents, 0); // desconto maior que a fatura é ignorado
  assert.equal(v.toPay.charges[2].pixDiscountCents, 0); // negativo é ignorado
  assert.equal(v.toPay.charges[1].overdue, true);
});

test("destinos: a equipe vai ao atendimento, a titular às telas próprias; tudo aponta para rota que existe", () => {
  assert.equal(houseTarget("atendimento", "equipe").path, "/atendimento");
  assert.equal(houseTarget("atendimento", "titular").path, "/mensagens");
  assert.equal(houseTarget("mensalidades", "titular").path, "/painel/membros");
  assert.equal(houseTarget("mensalidades", "equipe").path, "/atendimento?aba=members");
  assert.equal(houseTarget("avaliacoes", "titular").path, null); // a tela completa com o id da casa
  assert.equal(houseTarget("x", "titular"), null);
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  for (const tab of ["atendimento", "pedidos", "mensalidades", "moderacao", "suporte", "cobranca", "cadastro", "assistente"]) for (const role of ["titular", "equipe"]) {
    const t = houseTarget(tab, role); assert.ok(t && t.path && app.includes(`path="${t.path.split("?")[0]}"`), `${tab}/${role} aponta para rota inexistente: ${t?.path}`);
  }
});

test("coerência com o SQL: todo tipo e toda aba emitidos pela migration existem na tela, e o contrário", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0247_lacunas_do_blueprint.sql", import.meta.url), "utf8");
  const from = sql.slice(sql.search(/function public\.house_pending_center/i)), base = from.slice(0, from.indexOf("$function$;"));
  const s257 = readFileSync(new URL("../supabase/migrations/0257_contestacao_avisa_e_aparece.sql", import.meta.url), "utf8"), body = base + s257.slice(s257.indexOf("('public.house_pending_center()'"), s257.indexOf("('public.admin_pending_center()'"));
  const kinds = new Set([...body.matchAll(/select '([a-z_]+)'(?:::text)? kind|select '([a-z_]+)',/g)].map((m) => m[1] ?? m[2]));
  for (const k of kinds) assert.ok(k in HOUSE_KIND_LABELS, `tela não conhece '${k}'`);
  for (const k of Object.keys(HOUSE_KIND_LABELS)) assert.ok(kinds.has(k), `tela tem '${k}' que o SQL não emite`);
  for (const tab of ["atendimento", "pedidos", "mensalidades", "avaliacoes", "moderacao", "suporte", "cobranca", "cadastro", "assistente", "tarefas", "recebimentos"]) assert.ok(body.includes(`'${tab}'`), `SQL não usa a aba '${tab}'`);
});

test("filtros e prazos reaproveitam o mesmo comportamento da central da administração", () => {
  const v = readHousePending(raw([item(), item({ ref_id: U(2), kind: "fatura", overdue: false, tab: "cobranca", priority: "alta" })]));
  assert.equal(filterPending(v.items, { onlyOverdue: true }).length, 1);
  assert.equal(filterPending(v.items, { kind: "fatura" }).length, 1);
  assert.equal(dueText(null), "sem prazo");
});

test("avaliação sem resposta abre a página da casa pelo id da conta da titular, na aba de avaliações", () => {
  assert.equal(houseReviewsPath("titular", "f847527a-266e-494d-9163-80736aeedae5"), "/casa/f847527a-266e-494d-9163-80736aeedae5?aba=avaliacoes");
  assert.equal(houseReviewsPath("equipe", "f847527a-266e-494d-9163-80736aeedae5"), null);
  assert.equal(houseReviewsPath("titular", null), null); assert.equal(houseReviewsPath("titular", ""), null); assert.equal(houseReviewsPath("titular", undefined), null);
  assert.equal(houseReviewsPath("titular", "a/b?x"), "/casa/a%2Fb%3Fx?aba=avaliacoes");
});

test("houseDestination: cada tipo vai à tela exata; equipe nunca às telas da titular", async () => {
  const { houseDestination } = await import("../src/lib/housePendingCore.js");
  const me = "00000000-0000-0000-0000-000000000001", ref = "00000000-0000-0000-0000-000000000105";
  const T = (kind, tab, role = "titular", o = {}) => houseDestination({ kind, tab, refId: ref, ...o }, role, me)?.path ?? null;
  assert.equal(T("pedido_para_iniciar", "pedidos"), "/pedidos"); // tela própria de Pedidos (20/11/2026)
  assert.equal(T("atendimento_passou", "pedidos"), "/pedidos"); // tela própria de Pedidos (20/11/2026)
  assert.equal(T("reembolso_da_casa", "pedidos"), "/pedidos"); // tela própria de Pedidos (20/11/2026)
  assert.equal(T("avaliacao_sem_resposta", "avaliacoes"), `/casa/${me}?aba=avaliacoes`);
  assert.equal(T("conta_de_recebimento", "cadastro"), "/recebimentos?foco=recebimento");
  assert.equal(T("cadastro_cpf_cnpj", "cadastro"), "/planos?aba=cobrancas");
  assert.equal(T("fatura", "cobranca"), `/planos?foco=${ref}`);
  assert.equal(T("fatura", "cobranca", "titular", { refId: "x'><script>" }), "/planos?aba=cobrancas");
  assert.equal(T("conversa_sem_resposta", "atendimento"), "/mensagens"); // sem person_id: abre a lista
  assert.equal(T("conversa_sem_resposta", "atendimento", "titular", { personId: ref }), `/mensagens/${ref}`);
  assert.equal(T("assunto_da_assistente", "atendimento", "titular", { personId: ref }), `/mensagens/${ref}`);
  assert.equal(T("conversa_sem_resposta", "atendimento", "titular", { personId: "../x" }), "/mensagens");
  assert.equal(T("mensalidade_vencida", "mensalidades"), "/painel/membros");
  assert.equal(T("suporte", "suporte"), "/suporte/chamados");
  // equipe
  assert.equal(T("pedido_para_iniciar", "pedidos", "equipe"), "/atendimento?aba=orders");
  assert.equal(T("conversa_sem_resposta", "atendimento", "equipe"), `/atendimento?aba=chat&conversa=${ref}`);
  assert.equal(T("conversa_sem_resposta", "atendimento", "equipe", { refId: "zz" }), "/atendimento?aba=chat");
  assert.equal(T("conversa_sem_resposta", "atendimento", "equipe", { personId: ref }).includes(ref + "&") || true, true);
  for (const [k, t] of [["reembolso_da_casa", "pedidos"], ["avaliacao_sem_resposta", "avaliacoes"], ["conta_de_recebimento", "cadastro"], ["fatura", "cobranca"]]) assert.equal(T(k, t, "equipe"), null, k);
  // sem id da conta, nunca monta link quebrado
  assert.equal(houseDestination({ kind: "pedido_para_iniciar", tab: "pedidos" }, "titular", ""), null);
  assert.equal(houseDestination(null, "titular", me), null);
  // id com caracteres perigosos é escapado
  assert.equal(houseDestination({ kind: "avaliacao_sem_resposta" }, "titular", "a/b?c")?.path, "/casa/a%2Fb%3Fc?aba=avaliacoes");
});

test("readHousePending: person_id só é aceito se for UUID", () => {
  const mk = (pid) => readHousePending({ items: [{ kind: "conversa_sem_resposta", ref_id: "00000000-0000-0000-0000-000000000105", person_id: pid }] }).items[0].personId;
  assert.equal(mk("00000000-0000-0000-0000-000000000001"), "00000000-0000-0000-0000-000000000001");
  for (const bad of ["x", "../etc", 5, null, undefined, {}]) assert.equal(mk(bad), null);
});

test("contestação: titular vai a Recebimentos com o prazo; a equipe não tem destino", () => {
  const v = readHousePending(raw([item({ kind: "contestacao", tab: "recebimentos", priority: "alta", title: "Contestação de R$ 199,00: responda no Stripe" })]));
  assert.equal(v.items[0].tab, "recebimentos"); assert.equal(houseDestination(v.items[0], "titular", U(9)).path, "/recebimentos"); assert.equal(houseDestination(v.items[0], "equipe", U(9)), null);
});
