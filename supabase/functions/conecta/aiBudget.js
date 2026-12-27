// Orçamento da IA (0251). Cópia idêntica em cada função que chama o modelo (teste garante). Nenhuma chamada sai sem reserva.
// Banco sem a 0251 (função nova publicada antes da migration): segue com os limites antigos. Qualquer OUTRA falha recusa: sem controle, sem consumo.
/** Reserva por operação, em milionésimos de dólar: acima do pior caso medido (25 mil tokens lidos e 1.500 escritos, duas chamadas). */
export const RESERVA_MICRO = 10000;
const AUSENTE = ["PGRST202", "42883"];
const inteiro = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.round(Number(x)) : 0);

export async function abrirOrcamento(admin, { op, house = null, user = null }) {
  let data, error;
  try { ({ data, error } = await admin.rpc("ai_budget_open", { p_op: op, p_house: house, p_user: user, p_reserve_micro: RESERVA_MICRO })); } catch (e) { error = { message: String(e?.message ?? e) }; }
  if (error && AUSENTE.includes(error.code)) return conta(admin, null, true, null);
  if (error || typeof data?.ok !== "boolean") { console.error("ai_budget_open", error?.message ?? "resposta inesperada"); return conta(admin, null, false, "indisponivel"); }
  return conta(admin, data.id ?? null, data.ok, data.reason ?? null);
}

function conta(admin, id, ok, reason) {
  let chamadas = 0, lidos = 0, escritos = 0, micro = 0, desconhecido = false, modelo = null, fechada = false, semCusto = false;
  return {
    ok, reason,
    /** Antes de cada pedido ao provedor. Enquanto a resposta não chega, o custo é desconhecido. */
    pedir() { chamadas++; desconhecido = true; },
    /** O provedor respondeu com erro HTTP: não cobrou. */
    recusado() { desconhecido = false; },
    /** O provedor respondeu: usa o custo que ele informa (usage.cost, em dólares). Sem esse campo, o custo fica desconhecido e vale o reservado. */
    respondeu(out) {
      const u = out?.usage ?? {}, custo = Number(u.cost); modelo = out?.model ?? modelo; lidos += inteiro(u.prompt_tokens); escritos += inteiro(u.completion_tokens);
      if (u.cost !== undefined && u.cost !== null && Number.isFinite(custo) && custo >= 0) { micro += Math.ceil(custo * 1e6); desconhecido = false; } else semCusto = true;
    },
    /** Uma vez, no fim, aconteça o que acontecer. Falha aqui não derruba a resposta: a linha aberta continua contando pelo reservado. */
    async fechar() {
      if (!id || fechada) return; fechada = true;
      try {
        const { error } = await admin.rpc("ai_budget_close", { p_id: id, p_model: modelo, p_calls: chamadas, p_prompt: lidos, p_completion: escritos, p_cost_micro: desconhecido || semCusto ? null : micro });
        if (error) console.error("ai_budget_close", error.message);
      } catch (e) { console.error("ai_budget_close", String(e?.message ?? e)); }
    },
  };
}
