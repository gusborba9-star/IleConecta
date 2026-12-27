// Primeiros passos da casa: o que falta para a página estar pronta para receber. Cada passo é conferido no que existe no banco, nunca marcado à mão. Puro e testável.
/** Mostra na ordem em que ajuda mais: quem chega pela primeira vez vê a casa, encontra o que contratar, paga e volta. */
export function firstSteps(d, { ownerId, payments = false, assistantReplies = 0 } = {}) {
  if (!d || typeof d !== "object" || !ownerId) return null;
  const casa = `/casa/${ownerId}`, ofertas = d.services + d.events > 0;
  return [
    { id: "apresentacao", done: Boolean(d.avatar && d.cover && String(d.about ?? "").trim().length >= 20), title: "Apresente a sua casa", text: "Com foto, capa e uma apresentação, quem chega reconhece a sua casa e confia antes de conversar.", action: "Editar página", to: `${casa}?editar=1` },
    { id: "oferta", done: ofertas, title: "Publique o primeiro atendimento", text: "Com um serviço ou ritual publicado, a sua casa aparece nas buscas e o cliente contrata na hora.", action: "Criar serviço", to: `${casa}?aba=servicos&novo=1` },
    ...(payments ? [{ id: "recebimento", done: d.charges === true, title: "Ative o recebimento", text: "O que o cliente paga cai direto na conta da sua casa, com comprovante para os dois.", action: "Ativar", to: "/recebimentos?foco=recebimento" }] : []),
    ...(d.bookable > 0 ? [{ id: "horarios", done: d.hours > 0, title: "Abra os seus horários", text: "O cliente escolhe um horário livre e a sua casa não precisa combinar um por um.", action: "Definir horários", to: "/agenda" }] : []),
    ...(assistantReplies > 0 ? [{ id: "assistente", done: d.assistant === true, title: "Dê um nome à sua assistente", text: "Ela recebe quem chama quando a sua casa está ocupada, orienta e vende o que você publicou.", action: "Configurar", to: "/perfil" }] : []),
    { id: "divulgar", done: d.followers > 0, title: "Chame quem já conhece a sua casa", text: "Mande o link da sua página para os seus contatos: as primeiras pessoas são as que já confiam em você.", action: "Copiar o link", to: null },
  ];
}
export const progress = (steps) => ({ done: steps.filter((s) => s.done).length, total: steps.length, next: steps.find((s) => !s.done) ?? null });
/** Guardado por casa, neste aparelho: "ok" (tudo feito, não consulta mais) ou "fechado" (a casa preferiu esconder). */
const KEY = "ile:primeiros-passos:";
export const readState = (id, st = globalThis.localStorage) => { try { const v = st.getItem(KEY + id); return v === "ok" || v === "fechado" ? v : null; } catch { return null; } };
export const writeState = (id, v, st = globalThis.localStorage) => { try { st.setItem(KEY + id, v); } catch { /* sem armazenamento: volta a aparecer */ } };
