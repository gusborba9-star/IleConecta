// Orçamento da IA (0251). Cópia idêntica em cada função que chama o modelo (teste garante). Nenhuma chamada sai sem reserva.
// Banco sem a 0251 (função nova publicada antes da migration): segue com os limites antigos. Qualquer OUTRA falha recusa: sem controle, sem consumo.
/** US$ por milhão de tokens = milionésimos de dólar por token. OpenRouter, conferido em 26/12/2026. `entrada` já é o preço de GRAVAR no cache (25% acima da leitura comum) onde ele existe.
 *  Só serve para estimar quando o provedor não informa o custo; quando informa (o normal), vale o dele. Modelo fora da tabela não é aceito em nenhuma função. */
export const PRECOS = {
  "anthropic/claude-haiku-5.5": { entrada: 0.125, saida: 0.5 },
  "openai/gpt-6-luna": { entrada: 0.125, saida: 0.5 },
  "openai/gpt-4o-mini": { entrada: 0.15, saida: 0.6 },   // só no teste do painel
};
/** Medido em 40 respostas reais: 2,3 letras por token em português. 2,2 erra para mais. */
export const LETRAS_POR_TOKEN = 2.2;
/** Reserva por operação, em milionésimos de dólar. Cobre o pior caso possível: prompt e histórico no limite, duas chamadas (resposta e reescrita). Dura segundos: ao fechar, vira o custo real. */
export const RESERVA_MICRO = 12000;
const AUSENTE = ["PGRST202", "42883"];
const num = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : 0);
const preco = (m) => PRECOS[m] ?? PRECOS["openai/gpt-4o-mini"];
/** Custo máximo de um pedido que ainda não teve resposta: prompt inteiro mais o limite de saída. */
export function estimar(corpo) { const p = preco(corpo?.model), letras = JSON.stringify(corpo?.messages ?? []).length; return Math.ceil((letras / LETRAS_POR_TOKEN) * p.entrada + num(corpo?.max_tokens ?? 1500) * p.saida); }

export async function abrirOrcamento(admin, { op, house = null, user = null }) {
  let data, error;
  try { ({ data, error } = await admin.rpc("ai_budget_open", { p_op: op, p_house: house, p_user: user, p_reserve_micro: RESERVA_MICRO })); } catch (e) { error = { message: String(e?.message ?? e) }; }
  if (error && AUSENTE.includes(error.code)) return conta(admin, null, true, null);
  if (error || typeof data?.ok !== "boolean") { console.error("ai_budget_open", error?.message ?? "resposta inesperada"); return conta(admin, null, false, "indisponivel"); }
  return conta(admin, data.id ?? null, data.ok, data.reason ?? null);
}

function conta(admin, id, ok, reason) {
  let chamadas = 0, lidos = 0, escritos = 0, micro = 0, pendente = 0, estimado = false, modelo = null, fechada = false, cache = 0, resultado = null;
  return {
    ok, reason,
    /** Antes de cada pedido ao provedor, com o corpo que vai ser enviado. Até a resposta chegar, vale a estimativa máxima deste pedido. */
    pedir(corpo) { chamadas++; pendente = estimar(corpo); modelo ??= corpo?.model ?? null; },
    /** Para que serviu (0254): conversa, venda, encaminhada, descartada, falha, ajuda ou teste. Vale o último informado antes de fechar. */
    resultado(r) { resultado = r; },
    /** O provedor respondeu com erro HTTP: pedido que falha não é cobrado. */
    recusado() { pendente = 0; },
    /** O provedor respondeu. Ordem: custo informado; tokens informados x preço; estimativa do pedido. */
    respondeu(out) {
      const u = out?.usage ?? {}, custo = u.cost === null || u.cost === undefined || u.cost === "" ? NaN : Number(u.cost), t = num(u.prompt_tokens), s = num(u.completion_tokens), p = preco(out?.model ?? modelo);
      modelo = out?.model ?? modelo; lidos += Math.round(t); escritos += Math.round(s); cache += Math.round(num(u.prompt_tokens_details?.cached_tokens));
      if (Number.isFinite(custo) && custo >= 0) micro += Math.ceil((custo + (u.is_byok === true ? num(u.cost_details?.upstream_inference_cost) : 0)) * 1e6 - 1e-6);
      else { micro += t ? Math.ceil(t * p.entrada + s * p.saida) : pendente; estimado = true; }
      pendente = 0;
    },
    /** Uma vez, no fim, aconteça o que acontecer. Pedido sem resposta (tempo esgotado, queda) entra pela estimativa. Falha aqui não derruba a resposta: a linha aberta continua contando pelo reservado. */
    async fechar() {
      if (!id || fechada) return; fechada = true;
      if (pendente) { micro += pendente; pendente = 0; estimado = true; }
      try {
        const base = { p_id: id, p_model: modelo, p_calls: chamadas, p_prompt: lidos, p_completion: escritos, p_cost_micro: micro, p_estimated: estimado };
        let { error } = await admin.rpc("ai_budget_close", { ...base, p_outcome: resultado, p_cached: cache });
        if (error && AUSENTE.includes(error.code)) ({ error } = await admin.rpc("ai_budget_close", base)); // banco com a 0251 e sem a 0254: fecha sem a classificação
        if (error) console.error("ai_budget_close", error.message);
      } catch (e) { console.error("ai_budget_close", String(e?.message ?? e)); }
    },
  };
}
