// Chaves PÚBLICAS `age` do backup. Aceita uma ou várias, separadas por espaço ou vírgula: a mestra (só com o proprietário) e a do ensaio (ambiente protegido "restauracao").
// Com duas, perder ou trocar a do ensaio não torna nenhuma cópia irrecuperável.
export function destinatarios(txt) {
  const l = String(txt ?? "").split(/[\s,]+/).filter(Boolean);
  return l.length && l.every((x) => /^age1[0-9a-z]{50,}$/.test(x)) ? l : null;
}
export function argsDe(txt) { const l = destinatarios(txt); if (!l) throw new Error("chave pública age ausente ou inválida"); return l.flatMap((x) => ["-r", x]); }
