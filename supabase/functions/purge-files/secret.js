// Comparação do segredo da rotina em tempo constante (evita vazamento por tempo de resposta). Retorna false para tipos/tamanhos diferentes.
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || a.length === 0) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
