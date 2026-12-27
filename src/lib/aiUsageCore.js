// Uso da IA por período (0254): textos, contas e planilha da tela do dono. Puro e testável; os números vêm do banco e as partes somam o total.
import { cell } from "./statementCore.js";
export const RESULTADO = { conversa: "Respondeu o cliente", venda: "Enviou o botão de pagamento", encaminhada: "Passou para a casa", descartada: "Descartada: a casa atendeu antes", falha: "Falhou", ajuda: "Respondeu na Conecta", teste: "Teste do painel", sem_ia: "Casa atendendo, IA não usada", sem_registro: "Sem classificação" };
export const FUNCAO = { assistente: "Assistente", conecta: "Conecta", teste: "Teste" };
export const PERIODOS = [{ id: "7", label: "Últimos 7 dias" }, { id: "30", label: "Últimos 30 dias" }, { id: "mes", label: "Este mês" }, { id: "datas", label: "Escolher as datas" }];
/** Compra de créditos no OpenRouter: 5,5%. O dólar é informado na tela. */
export const TAXA_COMPRA = 1.055, DOLAR_PADRAO = 5.65;
export const PACOTES = [{ n: 80, preco: 19.9 }, { n: 200, preco: 49.9 }, { n: 500, preco: 89.9 }];
/** Amostra mínima para decidir limite e preço. Abaixo disso, os números aparecem com o aviso. */
export const AMOSTRA = { dias: 20, casas: 5, respostas: 300 };
const dia = (d) => d.toISOString().slice(0, 10), num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
/** Dias em UTC, como o orçamento e o OpenRouter. */
export function periodo(id, agora = new Date()) {
  const fim = dia(agora);
  if (id === "mes") return { from: `${fim.slice(0, 8)}01`, to: fim };
  return { from: dia(new Date(agora.getTime() - (id === "7" ? 6 : 29) * 86400000)), to: fim };
}
export function periodoValido(p, agora = new Date()) {
  const a = Date.parse(`${p?.from}T00:00:00Z`), b = Date.parse(`${p?.to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "Informe as duas datas.";
  if (a > b) return "O início precisa vir antes do fim.";
  if (b > agora.getTime()) return "O fim não pode ser depois de hoje.";
  return b - a > 365 * 86400000 ? "O período vai até 366 dias." : null;
}
export const reais = (micro, dolar = DOLAR_PADRAO) => (num(micro) / 1e6) * dolar * TAXA_COMPRA;
export const lerDolar = (t) => { const n = Number(String(t ?? "").trim().replace(",", ".")); return Number.isFinite(n) && n >= 1 && n <= 50 ? n : null; };
/** Dias entre o primeiro uso e o fim do período: um piloto que começou ontem não vira "30 dias de pouco uso". */
export function diasMedidos(rel) { const p = (rel?.by_day ?? []).find((d) => num(d.uses) > 0); return p ? Math.round((Date.parse(`${rel.to}T00:00:00Z`) - Date.parse(`${p.day}T00:00:00Z`)) / 86400000) + 1 : 0; }

/** O que os dados sugerem para teto e pacotes. Sugestão: quem decide é o dono. */
export function dimensionar(rel, { dolar = DOLAR_PADRAO, planos = {}, pacotes = PACOTES } = {}) {
  const dias = diasMedidos(rel), t = rel?.total ?? {}, casas = (rel?.by_house ?? []).filter((c) => num(c.uses) > 0), p95 = num(t.p95_answer) || num(t.avg_answer);
  if (!dias || !casas.length || !p95) return null;
  const mes = (x) => (num(x) / dias) * 30, faltas = [];
  if (dias < AMOSTRA.dias) faltas.push(`${dias} de ${AMOSTRA.dias} dias`);
  if (casas.length < AMOSTRA.casas) faltas.push(`${casas.length} de ${AMOSTRA.casas} casas`);
  if (num(t.answers) < AMOSTRA.respostas) faltas.push(`${num(t.answers)} de ${AMOSTRA.respostas} respostas`);
  // cheia: todas as casas usando a franquia inteira, no custo das respostas mais caras, mais o que não é de casa (Conecta e testes)
  const deCasas = casas.reduce((a, c) => a + num(c.micro), 0), cheia = casas.reduce((a, c) => a + num(c.limit) * p95, 0) + mes(num(t.micro) - deCasas), ritmo = mes(t.micro);
  const porPlano = Object.entries(casas.reduce((m, c) => { (m[c.plan ?? ""] ??= []).push(c); return m; }, {})).filter(([k]) => k).map(([plan, l]) => {
    const preco = num(planos[plan]?.monthly) || null, medio = l.reduce((a, c) => a + mes(c.micro), 0) / l.length, limite = num(l[0].limit);
    return { plan, nome: planos[plan]?.name ?? plan, casas: l.length, medio: Math.round(medio), respostas: Math.round(l.reduce((a, c) => a + mes(c.delivered), 0) / l.length), limite, cheio: Math.round(limite * p95), pct: preco ? (reais(medio, dolar) / preco) * 100 : null, pctCheio: preco ? (reais(limite * p95, dolar) / preco) * 100 : null };
  }).sort((a, b) => b.medio - a.medio);
  return { dias, suficiente: !faltas.length, faltas, ritmo: Math.round(ritmo), cheia: Math.round(cheia), tetoSugerido: Math.max(5, Math.ceil((ritmo * 1.5) / 1e6 / 5) * 5), porPlano, pacotes: pacotes.map((p) => { const custo = reais(p.n * p95, dolar); return { ...p, custo, pct: (custo / p.preco) * 100 }; }) };
}
const usd6 = (m) => (num(m) / 1e6).toFixed(6).replace(".", ",");
/** Uma linha por casa, funcionalidade, resultado e modelo. Sem pessoas e sem conversas. */
export function usoCsv(rel) {
  const head = ["De", "Até", "Casa", "Funcionalidade", "Resultado", "Modelo", "Usos", "Chamadas", "Tokens de entrada", "Do cache", "Tokens de saída", "Custo em US$"];
  const l = (rel?.detail ?? []).map((d) => [rel.from, rel.to, d.house || "—", FUNCAO[d.op] ?? d.op, RESULTADO[d.outcome] ?? d.outcome, d.model, d.uses, d.calls, d.prompt, d.cached, d.completion, usd6(d.micro)]);
  return "\uFEFF" + [head, ...l].map((x) => x.map(cell).join(";")).join("\r\n") + "\r\n";
}
