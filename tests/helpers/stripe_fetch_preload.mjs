// Pré-carga de teste: substitui fetch por um Stripe de mentira controlado por STRIPE_FAKE_MODE e registra as chamadas em STRIPE_FAKE_LOG.
import { appendFileSync } from "node:fs";
const lidas = {};
const mode = process.env.STRIPE_FAKE_MODE ?? "test";
const log = (o) => appendFileSync(process.env.STRIPE_FAKE_LOG, JSON.stringify(o) + "\n");
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url)); const m = opts.method ?? "GET";
  log({ host: u.host, path: u.pathname, busca: u.search, method: m, auth: opts.headers?.Authorization ?? null });
  const res = (st, b) => ({ ok: st < 300, status: st, json: async () => b });
  if (u.pathname === "/v1/balance") {
    if (mode === "live") return res(200, { livemode: true });
    if (mode === "unknown") return res(200, {});
    if (mode === "leak") throw new Error(`falha de rede com ${opts.headers.Authorization}`);
    return res(200, { livemode: false });
  }
  // recusa real observada em 25/12/2026: a API v2 devolve 415 para corpo de formulário declarado
  if (u.pathname.startsWith("/v2/") && Object.entries(opts.headers ?? {}).some(([k, v]) => k.toLowerCase() === "content-type" && !/^application\/json/.test(v))) return res(415, { error: { code: "wsp_415_illegal_request_content_type" } });
  if (u.pathname === "/v1/webhook_endpoints" || u.pathname === "/v2/core/event_destinations") {
    // STRIPE_FAKE_DESTINOS = { v1: [página, ...], v2: [página, ...] }: a n-ésima leitura de cada lista recebe a n-ésima página (a última se repete); ausente = lista vazia
    const v = u.pathname.startsWith("/v1") ? "v1" : "v2", D = JSON.parse(process.env.STRIPE_FAKE_DESTINOS ?? "{}")[v];
    if (!D) return res(200, v === "v1" ? { object: "list", has_more: false, data: [] } : { data: [], next_page_url: null, previous_page_url: null });
    lidas[v] = (lidas[v] ?? 0) + 1; const pag = D[Math.min(lidas[v], D.length) - 1];
    return res(pag.http ?? 200, pag);
  }
  if (u.pathname === "/v1/customers/search") return res(200, { livemode: false, has_more: false, data: [{ id: "cus_ok" }, { id: "cus_alheio" }] });
  if (u.pathname === "/v1/customers/cus_ok" && m === "GET") return res(200, { id: "cus_ok", livemode: false, metadata: { teste: "idempotencia_0235", run: "x" } });
  if (u.pathname === "/v1/customers/cus_alheio" && m === "GET") return res(200, { id: "cus_alheio", livemode: false, metadata: { house_id: "real" } });
  if (u.pathname === "/v1/customers" && m === "POST") return res(200, { id: "cus_novo", livemode: false, metadata: {} });
  if (m === "DELETE") return res(200, { deleted: true, livemode: false });
  return res(404, { error: { code: "nao_simulado" } });
};
