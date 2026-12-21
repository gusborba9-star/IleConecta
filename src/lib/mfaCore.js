// Regras da tela do segundo fator (TOTP), sem rede: o que a pessoa precisa fazer agora. A validação de verdade é no servidor (aal2 no token).
export const MIN_FACTORS = 2; // o Supabase não emite códigos de reserva: dois aparelhos/aplicativos evitam ficar trancado

/** factors = fatores TOTP já verificados; aal = nível atual do token. */
export function mfaStep({ factors, aal, enforced }) {
  const verified = (Array.isArray(factors) ? factors : []).filter((f) => f?.status === "verified");
  if (verified.length === 0) return { step: "enroll", verified: 0, needSecond: false, needChallenge: false, blocked: enforced === true };
  return { step: aal === "aal2" ? "ok" : "challenge", verified: verified.length, needSecond: verified.length < MIN_FACTORS, needChallenge: aal !== "aal2", blocked: false };
}

/** Código do aplicativo: exatamente 6 dígitos (espaços ignorados). */
export function cleanCode(v) {
  const c = String(v ?? "").replace(/\s+/g, "");
  return /^\d{6}$/.test(c) ? c : null;
}

/** Erro do servidor "mfa_required" (403) -> a tela deve pedir o código. */
export function isMfaRequired(err) {
  return err?.code === "mfa_required" || /mfa_required/.test(String(err?.message ?? ""));
}
