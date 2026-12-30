export const MIN_FACTORS: number;
export const MFA_EVENT: string;
export interface FactorLike { id?: string; status?: string; friendly_name?: string; factor_type?: string }
type Factors = readonly FactorLike[] | null | undefined;
export interface MfaStep { step: "enroll" | "challenge" | "ok"; verified: number; needSecond: boolean; needChallenge: boolean; blocked: boolean }
export function mfaStep(a: { factors: Factors; aal: string | null | undefined; enforced?: boolean }): MfaStep;
export function cleanCode(v: unknown): string | null;
export function nextFactorName(factors: Factors): string;
export function abandoned(factors: Factors): string[];
export type VerifyResult = "ok" | "codigo" | "limite" | "falha" | "sem_fator";
export function verifyAny(factors: Factors, code: string, verify: (id: string, code: string) => Promise<unknown>): Promise<VerifyResult>;
export const VERIFY_MSG: Record<Exclude<VerifyResult, "ok">, string>;
export function isMfaRequired(err: unknown): boolean;
export function responseAsksMfa(url: string, res: Response): Promise<boolean>;
