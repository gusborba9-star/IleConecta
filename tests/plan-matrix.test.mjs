import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_PLAN_MATRIX, minPlanFor, CAP_NUMBER_KEYS, CAP_FLAG_KEYS, sanitizePlanMatrix, planCap, renderBenefit, benefitsFor, cloneDefaultMatrix } from "../src/lib/planMatrixCore.js";
import { DEFAULT_CONFIG, sanitizeConfig } from "../src/lib/platformConfigCore.js";
import { PLAN_LIMITS, planLimits, checkGate, canSell, allowedDiscountPercent } from "../supabase/functions/assistant-chat/logic.js";

const clone = () => cloneDefaultMatrix();

test("a matriz inicial tem todas as chaves nos quatro planos", () => {
  for (const plan of ["gratis", "base", "intermediario", "maximo"]) {
    const keys = Object.keys(DEFAULT_PLAN_MATRIX.caps[plan]).sort();
    assert.deepEqual(keys, [...CAP_NUMBER_KEYS, ...CAP_FLAG_KEYS].sort(), plan);
    assert.ok(DEFAULT_PLAN_MATRIX.copy[plan].tagline.length > 0);
  }
});

test("os valores iniciais batem com a matriz aprovada pelo proprietário (14/11/2026)", () => {
  const c = DEFAULT_PLAN_MATRIX.caps;
  const row = (k) => ["gratis", "base", "intermediario", "maximo"].map((p) => c[p][k]);
  assert.deepEqual(row("campaign_links"), [0, 0, 2, 30]);
  assert.deepEqual(row("quick_replies"), [0, 3, 10, 50]);
  assert.deepEqual(row("campaign_card_styles"), [0, 0, 1, 3]);
  assert.deepEqual(row("included_seats"), [0, 0, 0, 1]);
  assert.deepEqual(row("assistant_replies"), [0, 100, 500, 1700]);
  assert.deepEqual(row("limit_services"), [3, 0, 0, 0]);
  assert.deepEqual(row("limit_rituals"), [2, 0, 0, 0]);
  assert.deepEqual(row("limit_posts_month"), [8, 0, 0, 0]);
  for (const k of ["chat_media", "members_area", "calendar_full", "campaign_daily_count", "campaign_insights_full", "ritual_video", "assistant_discount"]) {
    assert.deepEqual(row(k), [false, false, false, true], k);
  }
  assert.deepEqual(row("assistant_sells"), [true, true, true, true]);
});

test("anti-divergência: o padrão do código é idêntico ao plan_matrix_default() do banco", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0206_plano_plus.sql", import.meta.url), "utf8"); // definição vigente (a 0206 acrescentou o plano Plus)
  const m = sql.match(/select '(\{"caps".*?\})'::jsonb;/s);
  assert.ok(m, "semente não encontrada");
  // a 0260 trocou uma frase por cima da 0206: aplica a mesma troca que o banco faz
  const t = readFileSync(new URL("../supabase/migrations/0260_minutos_de_video_explicados.sql", import.meta.url), "utf8"), v = (n) => new RegExp(`${n} constant text := '(.*)';`).exec(t)[1];
  assert.ok(m[1].includes(v("v_old")), "a frase trocada existia");
  assert.deepEqual(JSON.parse(m[1].replace(v("v_old"), v("v_new"))), DEFAULT_PLAN_MATRIX);
});

test("anti-divergência: a assistente (constantes de reserva) bate com a matriz inicial", () => {
  for (const plan of ["gratis", "base", "intermediario", "maximo", "plus"]) {
    const c = DEFAULT_PLAN_MATRIX.caps[plan];
    assert.deepEqual(PLAN_LIMITS[plan], { monthlyReplies: c.assistant_replies, canSell: c.assistant_sells, canDiscount: c.assistant_discount }, plan);
  }
});

test("sanitize: lixo vira a matriz inicial; campo inválido volta só ele", () => {
  assert.deepEqual(sanitizePlanMatrix(null), DEFAULT_PLAN_MATRIX);
  assert.deepEqual(sanitizePlanMatrix("x"), DEFAULT_PLAN_MATRIX);
  assert.deepEqual(sanitizePlanMatrix([]), DEFAULT_PLAN_MATRIX);
  const m = clone(); m.caps.base.campaign_links = 5; m.caps.maximo.quick_replies = "50"; m.caps.maximo.chat_media = "sim"; m.caps.intermediario.assistant_replies = 1.5;
  const s = sanitizePlanMatrix(m);
  assert.equal(s.caps.base.campaign_links, 5);
  assert.equal(s.caps.maximo.quick_replies, 50);
  assert.equal(s.caps.maximo.chat_media, true);
  assert.equal(s.caps.intermediario.assistant_replies, 500);
});

test("sanitize respeita as faixas", () => {
  const m = clone(); m.caps.base.campaign_links = 1001; m.caps.base.quick_replies = -1; m.caps.maximo.assistant_replies = 100001; m.caps.maximo.included_seats = 21;
  const s = sanitizePlanMatrix(m);
  assert.equal(s.caps.base.campaign_links, 0);
  assert.equal(s.caps.base.quick_replies, 3);
  assert.equal(s.caps.maximo.assistant_replies, 1700);
  assert.equal(s.caps.maximo.included_seats, 1);
});

test("sanitize dos textos: vazio, longo, lista demais, ferramenta desconhecida", () => {
  const m = clone();
  m.copy.base.tagline = "   ";
  m.copy.intermediario.benefits = [{ text: "ok", feature: "segredo" }, { text: "  ", feature: null }, { text: 5 }, "solto", { text: "x".repeat(300), feature: "ritual_video" }];
  m.copy.maximo.benefits = Array.from({ length: 20 }, (_, i) => ({ text: "item " + i, feature: null }));
  const s = sanitizePlanMatrix(m);
  assert.equal(s.copy.base.tagline, DEFAULT_PLAN_MATRIX.copy.base.tagline);
  assert.deepEqual(s.copy.intermediario.benefits.map((b) => b.feature), [null, "ritual_video"]);
  assert.equal(s.copy.intermediario.benefits[1].text.length, 200);
  assert.equal(s.copy.maximo.benefits.length, 12);
  m.copy.base.benefits = [];
  assert.deepEqual(sanitizePlanMatrix(m).copy.base.benefits, []);
});

test("planCap: plano ou chave desconhecidos valem como o Grátis (o mais restrito)", () => {
  const m = DEFAULT_PLAN_MATRIX;
  assert.equal(planCap(m, "maximo", "campaign_links"), 30);
  assert.equal(planCap(m, "xx", "campaign_links"), 0);
  assert.equal(planCap(m, "xx", "members_area"), false);
  assert.equal(planCap(m, null, "chat_media"), false);
  assert.equal(planCap(null, "maximo", "chat_media"), true);
  assert.equal(planCap(m, "maximo", "nao_existe"), undefined);
});

test("texto com números calculados; chave desconhecida some; item zerado não aparece", () => {
  assert.equal(renderBenefit("Até {campaign_links} links", { campaign_links: 30 }), "Até 30 links");
  assert.equal(renderBenefit("Olá {segredo} e {__proto__}", { campaign_links: 1 }), "Olá  e ");
  assert.equal(renderBenefit("{assistant_replies}", {}), "");
  const m = clone();
  m.copy.base.benefits = [{ text: "Até {campaign_links} links", feature: null }, { text: "Sempre aparece", feature: null }];
  assert.deepEqual(benefitsFor(m, "base", () => true).map((b) => b.text), ["Sempre aparece"]);
  m.caps.base.campaign_links = 4;
  assert.deepEqual(benefitsFor(m, "base", () => true).map((b) => b.text), ["Até 4 links", "Sempre aparece"]);
});

test("o vídeo de 30 s só aparece com o interruptor ligado, e aparece como novidade", () => {
  const off = benefitsFor(DEFAULT_PLAN_MATRIX, "maximo", () => false);
  assert.ok(!off.some((b) => /Vídeo de 30/.test(b.text)));
  assert.ok(off.every((b) => !b.isNew));
  const on = benefitsFor(DEFAULT_PLAN_MATRIX, "maximo", (f) => f === "ritual_video");
  const v = on.find((b) => /Vídeo de 30/.test(b.text));
  assert.ok(v && v.isNew);
  // nos outros planos nada muda
  assert.deepEqual(benefitsFor(DEFAULT_PLAN_MATRIX, "base", () => true).length, DEFAULT_PLAN_MATRIX.copy.base.benefits.length);
});

test("a página de planos nunca mostra '{...}' nem 'undefined' nem 'NaN'", () => {
  for (const plan of ["gratis", "base", "intermediario", "maximo"]) for (const b of benefitsFor(DEFAULT_PLAN_MATRIX, plan, () => true)) assert.ok(!/[{}]|undefined|NaN/.test(b.text), b.text);
});

test("a matriz entra na configuração da plataforma e nunca falta", () => {
  assert.deepEqual(DEFAULT_CONFIG.plan_matrix, DEFAULT_PLAN_MATRIX);
  assert.deepEqual(sanitizeConfig({}).plan_matrix, DEFAULT_PLAN_MATRIX);
  assert.deepEqual(sanitizeConfig(undefined).plan_matrix, DEFAULT_PLAN_MATRIX);
  const edited = clone(); edited.caps.base.quick_replies = 2;
  assert.equal(sanitizeConfig({ plan_matrix: edited }).plan_matrix.caps.base.quick_replies, 2);
});

test("assistente: limites vêm da matriz; matriz ausente ou inválida cai nas constantes", () => {
  assert.deepEqual(planLimits("intermediario", null), PLAN_LIMITS.intermediario);
  assert.deepEqual(planLimits("intermediario", DEFAULT_PLAN_MATRIX), PLAN_LIMITS.intermediario);
  const m = clone(); m.caps.intermediario.assistant_replies = 400; m.caps.intermediario.assistant_discount = true;
  assert.deepEqual(planLimits("intermediario", m), { monthlyReplies: 400, canSell: true, canDiscount: true });
  for (const bad of [{}, { caps: null }, { caps: { intermediario: { assistant_replies: "300", assistant_sells: true, assistant_discount: false } } }, { caps: { intermediario: { assistant_replies: -1, assistant_sells: true, assistant_discount: false } } }, { caps: { intermediario: { assistant_replies: 5, assistant_sells: 1, assistant_discount: false } } }]) {
    assert.deepEqual(planLimits("intermediario", bad), PLAN_LIMITS.intermediario, JSON.stringify(bad));
  }
  assert.deepEqual(planLimits("xx", DEFAULT_PLAN_MATRIX), PLAN_LIMITS.gratis);
});

test("assistente: mudar a matriz muda o bloqueio de cota, a venda e o desconto", () => {
  const assistant = { enabled: true, can_sell: true, can_discount: true, max_discount_percent: 10 };
  const gate = (plan, used, matrix) => checkGate({ plan, assistant, usedThisMonth: used, usedByUserInWindow: 0, matrix });
  assert.equal(gate("intermediario", 499, DEFAULT_PLAN_MATRIX), null);
  assert.equal(gate("intermediario", 500, DEFAULT_PLAN_MATRIX), "cota_mensal");
  const m = clone(); m.caps.intermediario.assistant_replies = 600;
  assert.equal(gate("intermediario", 500, m), null);
  assert.equal(gate("intermediario", 600, m), "cota_mensal");
  assert.equal(gate("gratis", 0, DEFAULT_PLAN_MATRIX), "plano_sem_assistente");
  m.caps.gratis.assistant_replies = 50;
  assert.equal(gate("gratis", 0, m), null);
  assert.equal(allowedDiscountPercent("intermediario", assistant, DEFAULT_PLAN_MATRIX), 0);
  m.caps.intermediario.assistant_discount = true;
  assert.equal(allowedDiscountPercent("intermediario", assistant, m), 10);
  assert.equal(canSell("base", assistant, DEFAULT_PLAN_MATRIX), true);
  m.caps.base.assistant_sells = false;
  assert.equal(canSell("base", assistant, m), false);
  // a casa continua mandando: sem a opção da casa, a matriz sozinha não libera
  assert.equal(allowedDiscountPercent("maximo", { ...assistant, can_discount: false }, DEFAULT_PLAN_MATRIX), 0);
  assert.equal(canSell("maximo", { ...assistant, can_sell: false }, DEFAULT_PLAN_MATRIX), false);
});

test("minPlanFor: o primeiro plano que inclui a ferramenta (para o selo da tela principal)", () => {
  assert.equal(minPlanFor(DEFAULT_PLAN_MATRIX, "members_area"), "maximo");
  assert.equal(minPlanFor(DEFAULT_PLAN_MATRIX, "campaign_links"), "intermediario");
  assert.equal(minPlanFor(DEFAULT_PLAN_MATRIX, "included_seats"), "maximo");
  assert.equal(minPlanFor(DEFAULT_PLAN_MATRIX, "assistant_sells"), "gratis");
  const m = clone(); m.caps.base.campaign_links = 1;
  assert.equal(minPlanFor(m, "campaign_links"), "base", "mudar a matriz muda o selo");
  for (const k of CAP_FLAG_KEYS) { m.caps.maximo[k] = false; m.caps.plus[k] = false; }
  m.caps.maximo.members_area = false;
  assert.equal(minPlanFor(m, "members_area"), null, "ninguém inclui");
});

test("o card do Grátis diz que o link e o QR code da casa estão incluídos", () => {
  assert.ok(DEFAULT_PLAN_MATRIX.copy.gratis.benefits.some((b) => /QR code/.test(b.text)));
});

test("tabela de comparação: 4 colunas por linha, sem undefined/NaN/{} e valores batem com a matriz", async () => {
  const { compareRows } = await import("../src/lib/planMatrixCore.js");
  const rows = compareRows(DEFAULT_PLAN_MATRIX);
  assert.ok(rows.length >= 10);
  for (const r of rows) {
    assert.equal(r.cells.length, 4);
    for (const c of r.cells) assert.doesNotMatch(c, /undefined|NaN|\{|\}/);
  }
  const by = (k) => rows.find((r) => r.key === k).cells;
  assert.deepEqual(by("limit_services"), ["3", "Sem limite", "Sem limite", "Sem limite"]);
  assert.deepEqual(by("assistant_replies"), ["—", "100", "500", "1.700"]);
  assert.deepEqual(by("members_area"), ["—", "—", "—", "Incluído"]);
  assert.ok(!compareRows(DEFAULT_PLAN_MATRIX, (f) => f !== "ritual_video").some((r) => r.key === "ritual_video"));
  assert.equal(compareRows(null).length, rows.length);
});

test("vídeo: minutos por mês começam em 0 em todos os planos e a linha só aparece na comparação quando algum plano tiver minutos", async () => {
  const { compareRows } = await import("../src/lib/planMatrixCore.js");
  for (const plan of ["gratis", "base", "intermediario", "maximo"]) assert.equal(DEFAULT_PLAN_MATRIX.caps[plan].video_minutes_month, 0, plan);
  assert.ok(!compareRows(clone()).some((r) => r.key === "video_minutes_month"));
  const m = clone(); m.caps.maximo.video_minutes_month = 3000;
  const row = compareRows(m).find((r) => r.key === "video_minutes_month");
  assert.ok(row);
  assert.deepEqual(row.cells, ["—", "—", "—", "3.000"]);
  assert.equal(sanitizePlanMatrix({ ...m, caps: { ...m.caps, maximo: { ...m.caps.maximo, video_minutes_month: -5 } } }).caps.maximo.video_minutes_month, 0);
});

test("0178: validação exige 20 limites por plano, a chave nova tem teto, e a matriz salva só ganha o que falta", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0178_minutos_de_video_na_matriz.sql", import.meta.url), "utf8").replace(/--.*$/gm, "");
  assert.match(sql, /"video_minutes_month":\[0,100000\]/);
  assert.match(sql, /count\(\*\) from jsonb_object_keys\(v\)\) <> 20/);
  assert.match(sql, /not \(\(v -> 'caps' -> p\) \? 'video_minutes_month'\)/);
  assert.ok(!/drop\s|truncate|delete\s+from/i.test(sql));
});
