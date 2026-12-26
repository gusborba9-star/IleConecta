/** Para onde voltar depois de entrar ou criar conta. Só aceita caminho do próprio app (nunca outro site). */
export function returnTo(state) {
  const raw = state && typeof state === "object" ? state.from : null;
  return typeof raw === "string" && /^\/(?![/\\])/.test(raw) ? raw : "/";
}
