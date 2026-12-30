/**
 * Junta leituras idênticas que estão em andamento ao mesmo tempo (a Home do cliente chegava a pedir a mesma coisa 3 e 4 vezes,
 * de componentes diferentes). Só junta leitura: GET e as funções de leitura da lista abaixo. Qualquer escrita (ou função fora da lista)
 * passa direto e ainda esvazia a lista de pedidos em andamento, para uma leitura feita depois da escrita nunca receber resposta velha.
 */
export const READ_RPCS = new Set([
  "vitrine_hidden_house_ids", "video_my_upcoming", "house_follow_summary", "review_summary", "my_staff_house",
  "my_post_text_locks", "my_post_delete_states", "my_memberships", "promotions_visible", "moments_feed", "my_reviewable",
  "my_account_gate", "is_admin", "admin_my_access", "has_security_word",
]);

/**
 * Leituras e batidas automáticas que só valem para quem está logado. Ao sair da conta, um relógio ou carregamento já em curso ainda as chamava
 * com a chave pública: o banco recusava (certo), mas registrava "permission denied", e ruído nos registros esconde erro de verdade.
 */
export const SESSION_RPCS = new Set([
  "touch_presence", "mark_delivered", "vitrine_hidden_house_ids", "house_follow_summary", "review_summary", "video_bank",
]);

/** true quando a chamada exige conta e o pedido saiu sem sessão (sem Authorization, ou com a própria chave pública). */
export function needsSession(url, headers, anonKey) {
  const rpc = RPC.exec(url);
  if (!anonKey || !rpc || !SESSION_RPCS.has(rpc[1])) return false;
  const auth = new Headers(headers ?? {}).get("authorization");
  return !auth || auth === `Bearer ${anonKey}`;
}

const RPC = /\/rest\/v1\/rpc\/([^/?]+)/;

function headersKey(headers) {
  if (!headers) return "";
  const h = new Headers(headers);
  return [...h.entries()].map(([k, v]) => `${k.toLowerCase()}=${v}`).sort().join("&");
}

/** Devolve true quando o pedido é uma leitura que pode ser compartilhada. */
export function isCoalescible(method, url) {
  const m = String(method || "GET").toUpperCase();
  if (!/\/rest\/v1\//.test(url)) return false;
  if (m === "GET") return true;
  if (m !== "POST") return false;
  const rpc = RPC.exec(url);
  return Boolean(rpc && READ_RPCS.has(rpc[1]));
}

/** Leitura travada na rede não segura as próximas: depois disto, um pedido igual vai de novo em vez de esperar o que parou. */
export const SHARE_MS = 5_000;
/** Nenhuma leitura fica pendurada para sempre (o banco desiste bem antes): vira falha, e a tela mostra que falhou ou tenta de novo. */
export const READ_TIMEOUT_MS = 30_000;

export function createCoalescingFetch(baseFetch, anonKey = "", { shareMs = SHARE_MS, timeoutMs = READ_TIMEOUT_MS } = {}) {
  const inflight = new Map();
  return async function coalescingFetch(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    // Sem sessão: responde aqui mesmo a recusa que o banco daria, sem ir à rede.
    if (needsSession(url, init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined), anonKey))
      return new Response(JSON.stringify({ code: "42501", message: "Entre na sua conta.", details: null, hint: null }), { status: 401, headers: { "content-type": "application/json" } });
    const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET");
    const body = init?.body;
    if (!isCoalescible(method, url) || (body != null && typeof body !== "string") || init?.signal) {
      if (String(method).toUpperCase() !== "GET") inflight.clear();
      return baseFetch(input, init);
    }
    const headers = init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined);
    const key = `${String(method).toUpperCase()} ${url} ${body ?? ""} ${headersKey(headers)}`;
    let p = inflight.get(key);
    if (!p) {
      const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined;
      p = baseFetch(input, signal ? { ...init, signal } : init);
      inflight.set(key, p);
      const clear = () => { clearTimeout(stale); if (inflight.get(key) === p) inflight.delete(key); };
      const stale = setTimeout(clear, shareMs);
      p.then(clear, clear);
    }
    const res = await p;
    return res.clone();
  };
}
