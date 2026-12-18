import test from "node:test";
import assert from "node:assert/strict";
import { buildSystemParts, buildSystemPrompt } from "../supabase/functions/assistant-chat/logic.js";

const base = () => ({
  house: { name: "Casa de Teste", category: "Umbanda", offerings: "Banhos e consultas" },
  assistant: { display_name: "Ana", profile: { about: "Casa antiga", faq: [{ q: "Onde fica?", a: "Rua A" }] }, instructions: "Seja acolhedora." },
  services: [{ title: "Banho de descarrego", kind: "limpeza", price_cents: 5000, bookable: true, duration_min: 30, next_slots: ["2026-12-20T13:00:00Z"] }],
  events: [{ title: "Gira de sexta", price_cents: 3000, mode: "presencial", starts_at: "2026-12-25T22:00:00Z", seats_left: 7 }],
  plan: "intermediario", payments: true,
});

test("a parte fixa não muda com hora, vagas restantes, horários livres nem aviso de passagem para a casa", () => {
  const a = buildSystemParts({ ...base(), now: new Date("2026-12-18T10:00:00Z") });
  const b = base();
  b.services[0].next_slots = ["2026-12-21T15:00:00Z"]; b.events[0].seats_left = 2;
  const c = buildSystemParts({ ...b, pending: { reason: "quer falar com a casa" }, now: new Date("2026-12-18T10:07:33Z") });
  assert.equal(a.stable, c.stable);
  assert.notEqual(a.dynamic, c.dynamic);
});

test("o que varia fica na parte dinâmica", () => {
  const { stable, dynamic } = buildSystemParts({ ...base(), pending: { reason: "dúvida" }, now: new Date("2026-12-18T10:00:00Z") });
  for (const t of ["SERVIÇOS DISPONÍVEIS:", "RITUAIS E EVENTOS ABERTOS (rituais", "7 vagas restantes", "A CASA JÁ FOI AVISADA", "Data e hora atuais"]) {
    assert.ok(dynamic.includes(t), `dinâmica deve ter: ${t}`);
    assert.ok(!stable.includes(t), `fixa não pode ter: ${t}`);
  }
});

test("a parte fixa carrega as regras e os dados escritos pela casa", () => {
  const { stable } = buildSystemParts({ ...base(), now: new Date() });
  for (const t of ["REGRAS INEGOCIÁVEIS", "PASSAR PARA A CASA", "ORIENTAÇÕES DA CASA", "SOBRE A CASA", "TRABALHOS QUE A CASA REALIZA", "Horário de atendimento"]) assert.ok(stable.includes(t), t);
});

test("o texto inteiro equivale às duas partes juntas e o tamanho da fixa permite cache (≥ 1024 tokens ≈ 4000 letras)", () => {
  const ctx = { ...base(), now: new Date("2026-12-18T10:00:00Z") };
  const { stable, dynamic } = buildSystemParts(ctx);
  assert.equal(buildSystemPrompt(ctx), `${stable}\n\n${dynamic}`);
  assert.ok(stable.length > 4000, `fixa com ${stable.length} letras`);
});

test("casas diferentes têm partes fixas diferentes (cache nunca mistura casas)", () => {
  const x = buildSystemParts({ ...base(), now: new Date() });
  const y = base(); y.house.name = "Outra Casa";
  assert.notEqual(x.stable, buildSystemParts({ ...y, now: new Date() }).stable);
});

// ---------- comparação com a versão anterior do prompt ----------
import * as antes from "./fixtures/assistant-logic-prompt-anterior.js";
import * as depois from "../supabase/functions/assistant-chat/logic.js";

const NOW = new Date("2026-12-18T10:00:00Z");
const cenarios = () => {
  const b = base();
  const full = { ...b, now: NOW, agenda: ["Sexta 20h — Gira aberta (traje branco)"], catalog: [{ name: "Jogo de búzios", price_text: "R$ 120", description: "Consulta" }], pending: { reason: "quer falar com a casa" } };
  return {
    completo: full,
    minimo: { house: { name: "Casa Mínima" }, assistant: { display_name: "", profile: {} }, services: [], events: [], plan: "gratis", now: NOW },
    sem_pagamento: { ...b, now: NOW, payments: false },
    com_desconto: { ...b, plan: "avancado", assistant: { ...b.assistant, max_discount_percent: 10 }, now: NOW },
    sem_agenda_com_pendente: { ...b, now: NOW, pending: { reason: "dúvida sobre preço" } },
    so_eventos: { ...b, services: [], now: NOW },
    so_servicos: { ...b, events: [], now: NOW },
    esgotado: { ...b, events: [{ ...b.events[0], seats_left: 0 }], now: NOW },
  };
};
const linhas = (t) => t.split("\n").filter((l) => l.trim() !== "").sort();

test("nenhuma regra, instrução, informação ou capacidade foi perdida: as mesmas linhas, só em outra ordem", () => {
  for (const [nome, ctx] of Object.entries(cenarios())) {
    const a = antes.buildSystemPrompt(ctx);
    const d = depois.buildSystemPrompt(ctx);
    assert.deepEqual(linhas(d), linhas(a), `cenário ${nome}`);
    assert.equal(d.length >= a.length - 4 && d.length <= a.length + 8, true, `tamanho ${nome}: ${a.length} → ${d.length}`);
  }
});

test("a ordem das regras e dos dados da casa, dentro de cada bloco, é a anterior", () => {
  for (const [nome, ctx] of Object.entries(cenarios())) {
    const a = antes.buildSystemPrompt(ctx).split("\n");
    const { stable, dynamic } = depois.buildSystemParts(ctx);
    const fixa = stable.split("\n"), din = dynamic.split("\n");
    const idx = (arr, l) => arr.indexOf(l);
    // toda linha da parte fixa aparece no prompt anterior na mesma ordem relativa
    let ult = -1;
    for (const l of fixa.filter((x) => x.trim())) { const i = a.indexOf(l, ult + 1); assert.ok(i > ult, `${nome}: linha fora de ordem na fixa: ${l.slice(0, 60)}`); ult = i; }
    ult = -1;
    for (const l of din.filter((x) => x.trim() && !x.startsWith("Data e hora"))) { const i = a.indexOf(l, ult + 1); assert.ok(i > ult, `${nome}: linha fora de ordem na dinâmica: ${l.slice(0, 60)}`); ult = i; }
  }
});

test("só varia fora do bloco cacheável: nada da parte fixa depende de hora, vagas, horários livres ou aviso", () => {
  const c = cenarios().completo;
  const variantes = [
    { ...c, now: new Date("2027-03-01T03:04:05.678Z") },
    { ...c, events: [{ ...c.events[0], seats_left: 1 }] },
    { ...c, services: [{ ...c.services[0], next_slots: [] }] },
    { ...c, pending: null },
    { ...c, pending: { reason: "outra coisa" } },
  ];
  const ref = depois.buildSystemParts(c).stable;
  for (const v of variantes) assert.equal(depois.buildSystemParts(v).stable, ref);
});

test("isolamento: duas casas nunca compartilham a parte fixa, mesmo com dados quase iguais", () => {
  const a = cenarios().completo;
  const casas = [
    { ...a, house: { ...a.house, name: "Casa B" } },
    { ...a, assistant: { ...a.assistant, instructions: "Outra orientação." } },
    { ...a, catalog: [] },
    { ...a, agenda: [] },
    { ...a, plan: "gratis" },
  ];
  const ref = depois.buildSystemParts(a).stable;
  for (const c of casas) assert.notEqual(depois.buildSystemParts(c).stable, ref);
});

test("tamanho mínimo para cache: a parte fixa de uma casa completa passa de 1024 tokens (limite da OpenAI) mesmo no pior caso (casa mínima)", () => {
  const { stable } = depois.buildSystemParts(cenarios().minimo);
  // ~4 letras por token em português é uma aproximação otimista; usa-se 3 como margem
  assert.ok(stable.length / 3 > 1024, `casa mínima: ${stable.length} letras ≈ ${Math.round(stable.length / 3)}+ tokens`);
});

test("formato para o provedor: com cache são duas partes e só a fixa leva o marcador; sem cache é um texto só com o mesmo conteúdo", () => {
  const parts = depois.buildSystemParts({ ...cenarios().completo });
  const com = depois.systemMessage(parts, true);
  assert.equal(com.role, "system");
  assert.equal(com.content.length, 2);
  assert.deepEqual(com.content[0].cache_control, { type: "ephemeral" });
  assert.equal(com.content[1].cache_control, undefined);
  assert.equal(com.content[0].text, parts.stable);
  const sem = depois.systemMessage(parts, false);
  assert.equal(typeof sem.content, "string");
  assert.equal(sem.content, `${parts.stable}\n\n${parts.dynamic}`);
  assert.equal(sem.content, depois.buildSystemPrompt({ ...cenarios().completo }));
});

test("registro de cache: lê os campos do OpenRouter e nunca inventa economia", () => {
  assert.deepEqual(depois.cacheStats({ prompt_tokens: 2000, prompt_tokens_details: { cached_tokens: 1500, cache_write_tokens: 0 } }), { prompt: 2000, cached: 1500, written: 0, pct: 75 });
  assert.deepEqual(depois.cacheStats({ prompt_tokens: 2000, prompt_tokens_details: { cache_write_tokens: 1800 } }), { prompt: 2000, cached: 0, written: 1800, pct: 0 });
  for (const u of [undefined, null, {}, { prompt_tokens: 100 }, { prompt_tokens: "x", prompt_tokens_details: { cached_tokens: -5 } }]) {
    const r = depois.cacheStats(u);
    assert.equal(r.cached, 0); assert.equal(r.pct, 0);
  }
  assert.ok(depois.cacheStats({ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 900 } }).pct <= 100);
});
