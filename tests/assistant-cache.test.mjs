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
