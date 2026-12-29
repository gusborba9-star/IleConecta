export interface StatementRow { id: string; kind: string; title: string; person: string; paidAt: string; gross: number; fee: number; provider: number | null; refunded: number; adjust: number; net: number; method: string; status: string }
export const KIND_LABEL: Record<string, string>;
export const STATUS_LABEL: Record<string, string>;
export function readStatement(rows: unknown): StatementRow[];
export function fromLedger(entries: unknown): StatementRow[];
export function totals(rows: StatementRow[]): { count: number; gross: number; fee: number; provider: number; refunded: number; adjust: number; net: number; pending: number };
export function months(now?: Date): { id: string; label: string; from: string; to: string }[];
export function day(iso: string): string;
export function statementCsv(rows: StatementRow[]): string;
export function receiptCode(id: string): string;
export const cell: (v: unknown) => string;
