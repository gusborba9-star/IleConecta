// Segundo fator no servidor: o nível de autenticação (aal) vem do token que o Supabase Auth já verificou (getUser); nunca de campo enviado pelo app.
// Cópia idêntica em payments/ e platform-billing/ (cada função é publicada sozinha); um teste garante que as duas são iguais.

/** Lê a claim `aal` do payload do JWT. Token ilegível = null (tratado como sem segundo fator). */
export function aalOfToken(token) {
  try {
    const part = String(token ?? "").split(".")[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const aal = JSON.parse(json)?.aal;
    return aal === "aal2" || aal === "aal1" ? aal : null;
  } catch (_) {
    return null;
  }
}

/** Com a exigência ligada, só aal2 passa. Desligada, tudo passa (nada muda até o dono ligar). */
export function mfaDecision({ enforced, aal }) {
  if (enforced !== true) return { ok: true };
  return aal === "aal2" ? { ok: true } : { ok: false, code: "mfa_required", message: "Confirme sua identidade com o segundo fator (código do aplicativo autenticador) para continuar." };
}
