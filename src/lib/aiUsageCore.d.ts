export interface AiUsageHouse { id: string; house: string; plan: string | null; uses: number; answers: number; delivered: number; credits: number; limit: number; sales: number; handoffs: number; lost: number; lost_micro: number; calls: number; prompt: number; completion: number; cached: number; days: number; p95: number; peak_micro: number; micro: number }
export interface AiUsage {
  from: string; to: string; days: number; cap_usd: number;
  total: { micro: number; uses: number; calls: number; answers: number; prompt: number; completion: number; cached: number; estimated: number; active_days: number; avg_answer: number; p95_answer: number };
  by_house: AiUsageHouse[]; by_feature: { op: string; outcome: string; uses: number; calls: number; micro: number }[]; by_model: { model: string; uses: number; prompt: number; completion: number; cached: number; micro: number }[];
  by_day: { day: string; uses: number; micro: number }[]; detail: { house: string; op: string; outcome: string; model: string; uses: number; calls: number; prompt: number; completion: number; cached: number; micro: number }[]; denied: { reason: string; n: number }[];
}
export interface Dimensionamento { dias: number; suficiente: boolean; faltas: string[]; ritmo: number; cheia: number; tetoSugerido: number; porPlano: { plan: string; nome: string; casas: number; medio: number; respostas: number; limite: number; cheio: number; pct: number | null; pctCheio: number | null }[]; pacotes: { n: number; preco: number; custo: number; pct: number }[] }
export const RESULTADO: Record<string, string>;
export const FUNCAO: Record<string, string>;
export const PERIODOS: { id: string; label: string }[];
export const TAXA_COMPRA: number;
export const DOLAR_PADRAO: number;
export const PACOTES: { n: number; preco: number }[];
export const AMOSTRA: { dias: number; casas: number; respostas: number };
export function periodo(id: string, agora?: Date): { from: string; to: string };
export function periodoValido(p: { from: string; to: string }, agora?: Date): string | null;
export function reais(micro: number, dolar?: number): number;
export function lerDolar(t: string): number | null;
export function diasMedidos(rel: AiUsage): number;
export function dimensionar(rel: AiUsage, o?: { dolar?: number; planos?: Record<string, { name: string; monthly: number | null }>; pacotes?: { n: number; preco: number }[] }): Dimensionamento | null;
export function usoCsv(rel: AiUsage): string;
