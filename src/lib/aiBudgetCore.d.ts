export type LimiteKey = "month_usd" | "day_usd" | "house_month_usd" | "house_day_usd" | "conecta_pct" | "teste_pct" | "person_day" | "per_minute";
export type AiBudgetConfig = Record<LimiteKey, number>;
export const LIMITES: { k: LimiteKey; label: string; min: number; max: number; inteiro?: boolean }[];
export const OPERACAO: Record<string, string>;
export const MOTIVO: Record<string, string>;
export function usd(micro: number): string;
export function pct(micro: number, tetoUsd: number): number;
export function lerLimites(rascunho: Record<string, string>): { valor?: AiBudgetConfig; erro?: string };
export function projecao(micro: number, agora?: Date): number | null;
