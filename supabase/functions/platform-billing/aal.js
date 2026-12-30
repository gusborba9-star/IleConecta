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

/** `enforced`: esta pessoa precisa do código (administração com a exigência ligada, ou quem escolheu ativar o segundo fator; o banco decide em mfa_required_for). Precisa: só aal2 passa. Não precisa: segue sem nada. `error`: o banco não respondeu se é exigido; na dúvida, só passa quem já provou o segundo fator. */
export function mfaDecision({ enforced, aal, error = null }) {
  if (error && aal !== "aal2") return { ok: false, status: 503, code: "mfa_unavailable", message: "Não foi possível conferir a segurança da sua conta agora. Tente de novo em instantes." };
  if (enforced !== true) return { ok: true };
  return aal === "aal2" ? { ok: true } : { ok: false, status: 403, code: "mfa_required", message: "Confirme sua identidade com o segundo fator (código do aplicativo autenticador) para continuar." };
}
