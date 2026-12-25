// Isolamento da conta em que o V1 roda. Regra: RECUSA POR PADRÃO. Qualquer destino de eventos que não esteja comprovadamente desligado impede o teste,
// seja qual for o evento que ele ouve: uma lista de "eventos perigosos" envelhece (evento novo, curinga, nome desconhecido) e deixaria passar.
// Lê as DUAS listas do Stripe: webhooks clássicos (/v1/webhook_endpoints) e destinos de eventos (/v2/core/event_destinations: webhook, Amazon EventBridge, Azure).
// Só leitura: recebe uma função `ler(caminho)` que faz GET. Lista que não possa ser examinada até o fim = erro (nunca "vazia").
const MAX_PAGINAS = 50;
export class IsolamentoNaoComprovado extends Error {}
const falha = (m) => { throw new IsolamentoNaoComprovado(m); };
/** Só para explicar a recusa: famílias que o V1 emite ou que as funções publicadas tratam. NÃO decide nada. */
const FAMILIAS = /^(v1\.)?(\*|(checkout\.session|payment_intent|charge|refund|customer|payment_method|setup_intent|application_fee|balance|payout)(\..+)?)$/;

function conferirItens(lista, vistos, nome) {
  for (const x of lista) {
    if (!x || typeof x !== "object" || typeof x.id !== "string" || !x.id) falha(`${nome}: item sem identificador`);
    if (vistos.has(x.id)) falha(`${nome}: a paginação repetiu um item`);
    if (x.livemode !== false) falha(`${nome}: item fora do modo TESTE`);
    vistos.set(x.id, x);
  }
}
async function webhooks(ler) {
  const vistos = new Map(), nome = "lista de webhooks"; let depois = null;
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const r = await ler(`/v1/webhook_endpoints?limit=100${depois ? `&starting_after=${encodeURIComponent(depois)}` : ""}`);
    if (!Array.isArray(r?.data) || typeof r.has_more !== "boolean") falha(`${nome}: resposta em formato inesperado`);
    conferirItens(r.data, vistos, nome);
    if (!r.has_more) return [...vistos.values()];
    if (!r.data.length) falha(`${nome}: diz que há mais, mas a página veio vazia`);
    depois = r.data.at(-1).id;
  }
  return falha(`${nome}: longa demais para examinar por inteiro`);
}
async function destinos(ler) {
  const vistos = new Map(), nome = "lista de destinos de eventos", base = "/v2/core/event_destinations"; let caminho = `${base}?limit=20`;
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const r = await ler(caminho);
    if (!Array.isArray(r?.data) || !(r.next_page_url === null || (typeof r.next_page_url === "string" && r.next_page_url))) falha(`${nome}: resposta em formato inesperado`);
    conferirItens(r.data, vistos, nome);
    if (r.next_page_url === null) return [...vistos.values()];
    let u; try { u = new URL(r.next_page_url, "https://api.stripe.com"); } catch { falha(`${nome}: endereço da próxima página inválido`); }
    if (u.origin !== "https://api.stripe.com" || u.pathname !== base) falha(`${nome}: a próxima página aponta para outro lugar`);
    if (!r.data.length) falha(`${nome}: diz que há mais, mas a página veio vazia`);
    caminho = u.pathname + u.search;
  }
  return falha(`${nome}: longa demais para examinar por inteiro`);
}
/** Devolve os destinos NÃO desligados (vazio = conta isolada). Lança IsolamentoNaoComprovado se alguma lista não puder ser examinada por inteiro. */
export async function destinosAtivos(ler) {
  const todos = new Map();
  for (const x of [...await webhooks(ler), ...await destinos(ler)]) {
    const e = Array.isArray(x.enabled_events) ? x.enabled_events.map(String) : [];
    const a = todos.get(x.id) ?? { id: x.id, desligado: true, eventos: new Set() };
    // só "disabled" explícito conta como desligado; as duas listas precisam concordar
    a.desligado = a.desligado && x.status === "disabled"; for (const k of e.length ? e : ["(sem lista de eventos)"]) a.eventos.add(k); todos.set(x.id, a);
  }
  return [...todos.values()].filter((x) => !x.desligado).map((x) => ({ id: x.id, eventos: [...x.eventos], afetam: [...x.eventos].filter((k) => FAMILIAS.test(k)) }));
}
