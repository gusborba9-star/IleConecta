// Denúncia de conteúdo: motivos, rótulos e o relato usado enquanto o banco ainda não tem a função própria (0245). Sem rede: testável.
export const CONTENT_REASONS = [
  { id: "conteudo_improprio", label: "Conteúdo impróprio" },
  { id: "odio", label: "Ódio ou intolerância religiosa" },
  { id: "golpe", label: "Golpe ou fraude" },
  { id: "assedio", label: "Ofensa ou assédio" },
  { id: "informacao_falsa", label: "Informação falsa" },
  { id: "menor", label: "Criança ou adolescente sem autorização" },
  { id: "outro", label: "Outro motivo" },
];
export const CONTENT_LABEL = { posts: "Publicação", post_comments: "Comentário", services: "Serviço", events: "Ritual", houses: "Página da casa" };
export const reasonLabel = (id) => CONTENT_REASONS.find((r) => r.id === id)?.label ?? id;

export function validateContentReport({ reason, details }) {
  if (!CONTENT_REASONS.some((r) => r.id === reason)) return "Escolha o motivo.";
  const d = String(details ?? "").trim();
  if (d.length > 500) return "Escreva até 500 caracteres.";
  if (reason === "outro" && d.length < 10) return "Conte o que aconteceu em pelo menos 10 letras.";
  return null;
}
const CASE_KIND = { golpe: "golpe_fraude", assedio: "abuso", odio: "abuso", informacao_falsa: "informacao_falsa" };
/** Chamado de suporte equivalente: a denúncia chega à administração mesmo antes da 0245. */
export function asSupportCase({ table, id, reason, details, excerpt, path }) {
  const label = CONTENT_LABEL[table] ?? "Conteúdo", lines = [`Motivo: ${reasonLabel(reason)}.`, details?.trim() ? `Relato: ${details.trim()}` : "", excerpt ? `Trecho: "${String(excerpt).slice(0, 300)}"` : "", `Onde: ${path}`, `Referência: ${table} ${id}`];
  return { kind: CASE_KIND[reason] ?? "conteudo_improprio", title: `Denúncia de ${label.toLowerCase()}: ${reasonLabel(reason)}`.slice(0, 120), description: lines.filter(Boolean).join("\n").slice(0, 2000) };
}
