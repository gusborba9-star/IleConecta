import test from "node:test";
import assert from "node:assert/strict";
import { filterHouses, promotedFirst, statesOf, toExplore } from "../src/lib/exploreCore.js";
import { invoiceLabel } from "../src/lib/platformBillingCore.js";
import { returnTo } from "../src/lib/returnTo.js";

const agora = Date.parse("2026-12-26T12:00:00Z");
const linha = (o = {}) => ({ owner_id: "d1", slug: "casa-luz", name: "Casa Luz", category: "Umbanda", tags: ["cura"], verified: true, profiles: { city: "Recife", state: "PE", bio: "Acolhimento" }, services: [], events: [], ...o });

test("só entra o que o visitante pode ver: serviço ativo e listado, ritual publicado e futuro", () => {
  const [h] = toExplore([linha({
    services: [{ title: "Passe", active: true, listed: true }, { title: "Privado", active: true, listed: false }, { title: "Parado", active: false, listed: true }],
    events: [{ id: "2", title: "Depois", starts_at: "2027-02-01T00:00:00Z", status: "publicado", price_cents: 100 }, { id: "1", title: "Antes", starts_at: "2027-01-01T00:00:00Z", status: "publicado", price_cents: 0 }, { id: "3", title: "Passado", starts_at: "2026-01-01T00:00:00Z", status: "publicado" }, { id: "4", title: "Rascunho", starts_at: "2027-01-01T00:00:00Z", status: "rascunho" }],
  })], "capa", agora);
  assert.deepEqual(h.services, ["Passe"]);
  assert.deepEqual(h.rituals.map((r) => r.title), ["Antes", "Depois"]);
  assert.equal(h.cover, "capa");
});
test("linhas estranhas são ignoradas, sem quebrar a página", () => {
  assert.deepEqual(toExplore(null, "", agora), []);
  assert.deepEqual(toExplore([null, {}, linha({ slug: "<script>" }), linha({ name: "" })], "", agora), []);
});
test("busca: sem acento, todas as palavras, por intenção e por estado", () => {
  const hs = toExplore([linha(), linha({ owner_id: "d2", slug: "ile-sol", name: "Ilê Sol", tags: [], profiles: [{ city: "São Paulo", state: "SP" }], services: [{ title: "Trabalho de amor", active: true, listed: true }] })], "", agora);
  const nomes = (f) => filterHouses(hs, f).map((h) => h.slug);
  assert.deepEqual(nomes({ q: "sao paulo" }), ["ile-sol"]);
  assert.deepEqual(nomes({ q: "luz recife" }), ["casa-luz"]);
  assert.deepEqual(nomes({ q: "amor" }), ["ile-sol"]);
  assert.deepEqual(nomes({ state: "PE" }), ["casa-luz"]);
  assert.deepEqual(nomes({ q: "nada disso" }), []);
  assert.deepEqual(statesOf(hs), ["PE", "SP"]);
  assert.deepEqual(promotedFirst(hs, ["d2"]).map((h) => h.slug), ["ile-sol", "casa-luz"]);
});
test("fatura devolvida não diz 'Paga'", () => {
  assert.equal(invoiceLabel({ status: "paga", amountCents: 1000, refundedCents: 0 }), "Paga");
  assert.equal(invoiceLabel({ status: "paga", amountCents: 1000, refundedCents: 1000 }), "Devolvida");
  assert.match(invoiceLabel({ status: "paga", amountCents: 1000, refundedCents: 400 }), /^Devolvida em parte \(R\$\s4,00\)$/);
  assert.equal(invoiceLabel({ status: "vencida", amountCents: 1000, refundedCents: 0 }), "Vencida");
});
test("volta depois do login: só caminho do próprio app", () => {
  assert.equal(returnTo({ from: "/casa/1?aba=x" }), "/casa/1?aba=x");
  for (const from of ["//mal.com", "/\\mal.com", "https://mal.com", "", null, 3]) assert.equal(returnTo({ from }), "/");
  assert.equal(returnTo(null), "/");
});
