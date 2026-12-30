// Regras da tela do segundo fator (TOTP), sem rede: o que a pessoa precisa fazer agora. A validação de verdade é no servidor (aal2 no token).
export const MIN_FACTORS = 2; // o Supabase não emite códigos de reserva: dois aparelhos/aplicativos evitam ficar trancado
export const MFA_EVENT = "ile:mfa-required"; // o servidor recusou por falta do segundo fator: a janela do código abre sozinha

const list = (factors) => (Array.isArray(factors) ? factors : []);

/** factors = todos os fatores TOTP da conta; aal = nível atual do token. */
export function mfaStep({ factors, aal, enforced }) {
  const verified = list(factors).filter((f) => f?.status === "verified");
  if (verified.length === 0) return { step: "enroll", verified: 0, needSecond: false, needChallenge: false, blocked: enforced === true };
  return { step: aal === "aal2" ? "ok" : "challenge", verified: verified.length, needSecond: verified.length < MIN_FACTORS, needChallenge: aal !== "aal2", blocked: false };
}

/** Código do aplicativo: exatamente 6 dígitos (espaços ignorados). */
export function cleanCode(v) {
  const c = String(v ?? "").replace(/\s+/g, "");
  return /^\d{6}$/.test(c) ? c : null;
}

/** Nome livre para o próximo aplicativo: o Auth recusa nome repetido, inclusive o de um aplicativo removido do meio da lista. */
export function nextFactorName(factors) {
  const used = new Set(list(factors).map((f) => f?.friendly_name));
  let n = 1;
  while (used.has(`Aplicativo ${n}`)) n++;
  return `Aplicativo ${n}`;
}

/** Cadastros começados e nunca confirmados: saem antes de começar outro (ocupam nome e vaga). */
export const abandoned = (factors) => list(factors).filter((f) => f?.status !== "verified" && f?.factor_type !== "phone").map((f) => f.id);

const wrongCode = (e) => e?.code === "mfa_verification_failed" || /invalid totp code/i.test(String(e?.message ?? ""));

/**
 * Confere o código em TODOS os aplicativos confirmados: a pessoa não sabe (nem precisa saber) de qual deles veio.
 * Só passa ao próximo quando o motivo foi "código errado"; limite de tentativas ou queda de rede para na hora.
 */
export async function verifyAny(factors, code, verify) {
  const ids = list(factors).filter((f) => f?.status === "verified").map((f) => f.id);
  if (ids.length === 0) return "sem_fator";
  for (const id of ids) {
    const error = await verify(id, code);
    if (!error) return "ok";
    if (!wrongCode(error)) return error?.status === 429 || /rate limit|too many/i.test(String(error?.message ?? "")) ? "limite" : "falha";
  }
  return "codigo";
}

export const VERIFY_MSG = {
  codigo: "Código incorreto ou vencido. Espere o próximo número no aplicativo e tente de novo.",
  limite: "Muitas tentativas. Aguarde um minuto e tente de novo.",
  falha: "Não foi possível conferir agora. Tente de novo.",
  sem_fator: "Sua conta ainda não tem um aplicativo autenticador cadastrado.",
};

/** Erro do servidor "mfa_required" (403) ou do Auth "insufficient_aal" (troca de senha com segundo fator) -> a tela deve pedir o código. */
export function isMfaRequired(err) {
  return err?.code === "mfa_required" || err?.code === "insufficient_aal" || /mfa_required|AAL2 session is required/i.test(String(err?.message ?? ""));
}

/** Só olha a resposta das funções do próprio projeto, e só as recusas (403): uma leitura a mais apenas quando algo já deu errado. */
export async function responseAsksMfa(url, res) {
  if (res?.status !== 403 || !/\/functions\/v1\//.test(String(url))) return false;
  try { return isMfaRequired(await res.clone().json()); } catch { return false; }
}
