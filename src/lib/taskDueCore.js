// Prazo de uma tarefa em palavras. O dia é o de Brasília, como no banco.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const todayBR = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
export function dueLabel(due, now = new Date()) {
  if (typeof due !== "string" || !DAY.test(due)) return null;
  const n = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${todayBR(now)}T12:00:00Z`)) / 86400000);
  if (n < 0) return { late: true, text: n === -1 ? "Venceu ontem" : `Venceu há ${-n} dias` };
  if (n < 2) return { late: false, text: n === 0 ? "Vence hoje" : "Vence amanhã" };
  return { late: false, text: `Até ${due.split("-").reverse().join("/")}` };
}
