// Intermediário entre as funções da bancada e o Stripe de TESTE verdadeiro (ensaio financeiro). É o ÚNICO lugar que conhece a chave: as funções usam uma chave de mentira,
// e aqui ela é trocada. Recusa por padrão: só o modo TESTE, só os caminhos previstos e, para escrever, só dentro da conta conectada criada NESTA execução.
import { destinosAtivos } from "../../scripts/stripe/isolamento_conta.mjs";
import { STRIPE_API_VERSION } from "../../supabase/functions/payments/stripeAdapter.js";

const BASE = "https://api.stripe.com";
/** Escritas permitidas. `conta` = exige a conta conectada desta execução no cabeçalho; `alvo` = a conta vem no caminho ou no corpo. */
const ESCRITAS = [
  { re: /^\/v2\/core\/accounts$/, cria: true }, { re: /^\/v2\/core\/account_links$/, alvo: true }, { re: /^\/v1\/accounts\/(acct_\w+)$/, alvo: true },
  { re: /^\/v1\/checkout\/sessions$/, conta: true }, { re: /^\/v1\/refunds$/, conta: true }, { re: /^\/v1\/payment_method_configurations\/pmc_\w+$/, conta: true },
  { re: /^\/v1\/payment_methods$/, conta: true, roteiro: true }, { re: /^\/v1\/payment_pages\/cs_test_\w+\/confirm$/, conta: true, roteiro: true }, { re: /^\/v1\/disputes\/(dp|du)_\w+$/, conta: true, roteiro: true },
];
export const chaveValida = (s) => /^sk_test_[A-Za-z0-9_]{20,}$/.test(String(s ?? ""));
export const mascarar = (texto, segredo) => String(texto).split(segredo).join("***").replace(/\b(sk|rk)_(test|live)_[A-Za-z0-9_]+/g, "$1_$2_***").replace(/\bacct_\w{8,}/g, (x) => `acct_…${x.slice(-4)}`); // o registro do GitHub é público

/** A sandbox do ensaio, pelo nome que ela tem no Stripe. As outras duas contas do projeto (a do app publicado e a "Área restrita") são recusadas mesmo que alguém troque o nome. */
export const SANDBOX = "V1 isolada", OUTRAS_CONTAS = ["BJ38OHLLDv", "BgdF2GsAze"];
const simples = (t) => String(t ?? "").trim().replace(/\s+/g, " ").toLowerCase();
export function conferirIdentidade(d) {
  const nome = d?.settings?.dashboard?.display_name ?? d?.business_profile?.name ?? "", final = String(d?.id ?? "").slice(-4);
  const ok = /^acct_\w{8,}$/.test(String(d?.id ?? "")) && simples(nome) === simples(SANDBOX) && !OUTRAS_CONTAS.some((x) => d.id.endsWith(x));
  return { ok, nome: String(nome).slice(0, 60), final, motivo: ok ? "" : `a chave é da conta "${String(nome).slice(0, 60) || "sem nome"}" (final ${final || "?"}), e não da sandbox "${SANDBOX}"` };
}

export function criarIntermediario({ segredo, soLeitura = false, fetchImpl = fetch, abortar = (m) => { throw new Error(m); } }) {
  if (!chaveValida(segredo)) throw new Error("Recusado: o ensaio só aceita chave de TESTE completa (sk_test_…).");
  const contas = new Set(), criados = new Set(); let perderProxima = null, isolada = false, morto = null, identidade = null, leituras = 0, escritas = 0;
  const parar = (m) => { morto = m; abortar(m); return [503, { error: { message: m } }]; };
  /** A única saída para a rede. */
  async function sair(metodo, caminho, { corpo, tipo, conta, idem, versao } = {}) {
    if (metodo !== "GET" && soLeitura) return parar("ABORTADO: escrita pedida numa conferência só de leitura.");
    if (metodo === "GET") leituras++; else escritas++;
    const r = await fetchImpl(BASE + caminho, { method: metodo, redirect: "error", headers: { Authorization: `Bearer ${segredo}`, "Stripe-Version": versao ?? STRIPE_API_VERSION, ...(tipo && corpo ? { "Content-Type": tipo } : {}), ...(conta ? { "Stripe-Account": conta } : {}), ...(idem ? { "Idempotency-Key": idem } : {}) }, body: corpo || undefined });
    const d = await r.json().catch(() => ({}));
    if (d?.livemode === true || d?.data?.some?.((x) => x?.livemode === true)) return parar("ABORTADO: o Stripe respondeu fora do modo TESTE.");
    return [r.status, d];
  }
  /** É a sandbox certa, nenhum destino de avisos ligado (senão o ensaio cairia em função publicada) e modo TESTE comprovado. */
  async function conferirIsolamento() {
    isolada = false; const [s, b] = await sair("GET", "/v1/balance"); if (s !== 200 || b.livemode !== false) return { ok: false, motivo: `modo TESTE não comprovado (${s} ${b?.error?.code ?? ""})` };
    const [si, conta] = await sair("GET", "/v1/account"); identidade = si === 200 ? conferirIdentidade(conta) : { ok: false, nome: "", final: "", motivo: `a conta não pôde ser lida (${si})` };
    if (!identidade.ok) return { ok: false, motivo: identidade.motivo, identidade };
    try { const at = await destinosAtivos(async (c) => { const [st, d] = await sair("GET", c); if (st !== 200) throw new Error(`leitura recusada: ${c.split("?")[0]} ${st}`); return d; }); isolada = at.length === 0; return { ok: isolada, motivo: isolada ? "" : `${at.length} destino(s) de avisos ligado(s)`, identidade }; } catch (e) { return { ok: false, motivo: mascarar(e.message, segredo) }; }
  }
  async function atender(caminho, metodo, corpo, h, quem) {
    if (morto) return [503, { error: { message: morto } }];
    const conta = h["stripe-account"] ?? null, rota = caminho.split("?")[0], nega = (m) => { console.error(`[ensaio] recusado: ${metodo} ${rota.replace(/_\w{8,}/g, "_…")} (${m})`); return [403, { error: { message: `intermediário: ${m}` } }]; };
    if (!/^\/v[12]\/[\w/.-]+$/.test(rota) || rota.includes("..")) return nega("caminho inválido");
    if (conta && !contas.has(conta)) return nega("conta que não é deste ensaio");
    let regra = null;
    if (metodo !== "GET") {
      if (metodo !== "POST") return nega("método não previsto");
      if (!isolada) return nega("isolamento não comprovado");
      regra = ESCRITAS.find((r) => r.re.test(rota)); if (!regra || (regra.roteiro && quem !== "roteiro")) return nega("escrita não prevista");
      if (regra.conta && !conta) return nega("escrita sem a conta do ensaio");
      if (regra.cria && contas.size >= 1) return nega("uma conta por execução");
      if (regra.alvo) { let a = rota.match(regra.re)[1]; if (!a) try { a = JSON.parse(corpo).account; } catch { /* recusado abaixo */ } if (!contas.has(a)) return nega("conta que não é deste ensaio"); }
    }
    const [s, d] = await sair(metodo, caminho, { corpo, tipo: h["content-type"], conta, idem: h["idempotency-key"], versao: h["stripe-version"] });
    if (regra?.cria && s < 300 && d.id) contas.add(d.id);
    if (metodo === "POST" && s < 300 && d.id) criados.add(d.id);
    if (s >= 400) console.error(mascarar(`[ensaio] Stripe ${s} ${metodo} ${rota} ${d?.error?.code ?? ""} ${d?.error?.message ?? ""}`, segredo).slice(0, 400));
    // Queda de rede de verdade: o Stripe já aceitou, mas a resposta não chega a quem pediu.
    if (quem === "funcao" && perderProxima && metodo === "POST" && perderProxima.test(rota) && s < 300) { perderProxima = null; return [0, null]; }
    return [s, d];
  }
  return { atender, conferirIsolamento, contas, get objetos() { return [...criados]; }, get contagem() { return { leituras, escritas }; }, perder: (re) => { perderProxima = re ? new RegExp(re) : null; } };
}
