export const MIN_FACTORS: number;
export interface MfaStep { step: "enroll" | "challenge" | "ok"; verified: number; needSecond: boolean; needChallenge: boolean; blocked: boolean }
export function mfaStep(a: { factors: { status?: string }[] | null | undefined; aal: string | null | undefined; enforced?: boolean }): MfaStep;
export function cleanCode(v: unknown): string | null;
export function isMfaRequired(err: unknown): boolean;
