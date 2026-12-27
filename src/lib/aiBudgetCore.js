// Orçamento da IA: textos e contas da tela da administração (puro, testável). As regras valem no banco (0251); aqui só se mostra e se confere antes de enviar.
export const LIMITES = [
  { k: "month_usd", label: "Teto do mês (US$)", min: 1, max: 1000 },
  { k: "day_usd", label: "Teto do dia (US$)", min: 0.1, max: 1000 },
  { k: "house_month_usd", label: "Por casa, no mês (US$)", min: 0.1, max: 1000 },
  { k: "house_day_usd", label: "Por casa, no dia (US$)", min: 0.05, max: 1000 },
  { k: "conecta_pct", label: "Conecta: parte do teto (%)", min: 0, max: 100 },
  { k: "teste_pct", label: "Testes do painel: parte do teto (%)", min: 0, max: 100 },
  { k: "person_day", label: "Respostas por pessoa, em 24 h", min: 5, max: 1000, inteiro: true },
  { k: "per_minute", label: "Pedidos por minuto, no total", min: 5, max: 1000, inteiro: true },
];
export const OPERACAO = { assistente: "Assistente das casas", conecta: "Conecta (suporte)", teste: "Testes do painel" };
export const MOTIVO = { mes: "Teto do mês", dia: "Teto do dia", operacao: "Parte da operação", casa_mes: "Casa, no mês", casa_dia: "Casa, no dia", pessoa: "Pessoa em 24 h", ritmo: "Pedidos demais por minuto" };
export const usd = (micro) => `US$ ${(Number(micro || 0) / 1e6).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const pct = (micro, tetoUsd) => (tetoUsd > 0 ? Math.min(100, Math.round((Number(micro || 0) / (tetoUsd * 1e6)) * 100)) : 0);
/** Aceita vírgula. Devolve { valor } ou { erro }. */
export function lerLimites(rascunho) {
  const valor = {};
  for (const l of LIMITES) { const t = String(rascunho?.[l.k] ?? "").trim().replace(",", "."), n = Number(t); if (t === "" || !Number.isFinite(n) || n < l.min || n > l.max || (l.inteiro && !Number.isInteger(n))) return { erro: `${l.label}: informe de ${String(l.min).replace(".", ",")} a ${l.max}.` }; valor[l.k] = n; }
  if (valor.day_usd > valor.month_usd) return { erro: "O teto do dia não pode passar do teto do mês." };
  if (valor.house_month_usd > valor.month_usd) return { erro: "O limite por casa no mês não pode passar do teto do mês." };
  if (valor.house_day_usd > valor.house_month_usd) return { erro: "O limite por casa no dia não pode passar do limite dela no mês." };
  return { valor };
}
/** Gasto no ritmo atual até o fim do mês (UTC). Só depois de 3 dias: antes disso, um dia de teste viraria previsão. */
export function projecao(micro, agora = new Date()) { const dia = agora.getUTCDate(), dias = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() + 1, 0)).getUTCDate(); return dia < 4 ? null : Math.round((Number(micro || 0) / dia) * dias); }
