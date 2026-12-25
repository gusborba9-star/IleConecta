// Pré-carga de teste: substitui fetch por um Stripe de mentira controlado por STRIPE_FAKE_MODE e registra as chamadas em STRIPE_FAKE_LOG.
import { appendFileSync } from "node:fs";
const mode = process.env.STRIPE_FAKE_MODE ?? "test";
const log = (o) => appendFileSync(process.env.STRIPE_FAKE_LOG, JSON.stringify(o) + "\n");
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(String(url)); const m = opts.method ?? "GET";
  log({ host: u.host, path: u.pathname, method: m, auth: opts.headers?.Authorization ?? null });
  const res = (st, b) => ({ ok: st < 300, status: st, json: async () => b });
  if (u.pathname === "/v1/balance") {
    if (mode === "live") return res(200, { livemode: true });
    if (mode === "unknown") return res(200, {});
    if (mode === "leak") throw new Error(`falha de rede com ${opts.headers.Authorization}`);
    return res(200, { livemode: false });
  }
  if (u.pathname === "/v1/webhook_endpoints") {
    const h = (enabled_events, status = "enabled") => ({ status, enabled_events, url: "https://exemplo.invalid/functions/v1/platform-billing" });
    const L = { ouve: [h(["checkout.session.completed", "payment_intent.succeeded"])], tudo: [h(["*"])], desligado: [h(["*"], "disabled")], livre: [h(["checkout.session.completed", "charge.refunded", "charge.dispute.created"])] };
    return mode === "sem-permissao" ? res(403, { error: { code: "forbidden" } }) : res(200, { has_more: mode === "muitos", data: L[mode] ?? [] });
  }
  if (u.pathname === "/v1/customers/search") return res(200, { livemode: false, has_more: false, data: [{ id: "cus_ok" }, { id: "cus_alheio" }] });
  if (u.pathname === "/v1/customers/cus_ok" && m === "GET") return res(200, { id: "cus_ok", livemode: false, metadata: { teste: "idempotencia_0235", run: "x" } });
  if (u.pathname === "/v1/customers/cus_alheio" && m === "GET") return res(200, { id: "cus_alheio", livemode: false, metadata: { house_id: "real" } });
  if (m === "DELETE") return res(200, { deleted: true, livemode: false });
  return res(404, { error: { code: "nao_simulado" } });
};
