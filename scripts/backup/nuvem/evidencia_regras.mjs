import { LIMITE_MIN } from "../../../infra/vigia/ritmo.js";
// Regras puras da evidência (sem rede e sem biblioteca): o que entra no relatório e o que aprova ou reprova. Usadas por evidencia.mjs.
/** Tira de um texto de erro o que poderia carregar conteúdo de linha do banco. */
export const semConteudo = (t) => String(t ?? "").split("\n").filter((l) => !/^(CONTEXT|DETAIL|HINT|LINE|QUERY|STATEMENT)\b|COPY \w+, line/i.test(l.trim())).join(" ").replace(/'[^']*'|"[^"]*@[^"]*"/g, "'…'").replace(/\S+@\S+/g, "…").slice(0, 300);
/** O selo restaurado é o que a cópia registrou? true, false ou null (sem registro: a cópia não chegou a gravar evidência). */
export function seloConfere(selo, registro) { return selo && registro?.selo_sha256 ? registro.conjunto === selo.execucao && registro.selo_sha256 === selo.sha256 : null; }
export function relatorioFinal({ bruto, isolamento, destruido, execucao, sha, selo_confere = null }) {
  const r = bruto ? JSON.parse(bruto) : { itens: [], aprovado: false, motivo: "a restauração não chegou a produzir relatório" };
  const itens = (r.itens ?? []).map((i) => ({ criterio: String(i.criterio).slice(0, 4), nome: String(i.nome).slice(0, 200), ok: i.ok === true, detalhe: semConteudo(i.detalhe) }));
  return { versao: 1, inicio: r.inicio ?? null, copia_de: r.backup ?? null, conjunto: r.execucao ?? null, rpo_minutos: r.rpo_minutos ?? null, rto_segundos: r.rto_segundos ?? null, itens, isolamento, destruido, selo_confere, codigo: sha ?? null, execucao: execucao ?? null,
    motivo: r.motivo, aprovado: r.aprovado === true && itens.length > 0 && itens.every((i) => i.ok) && isolamento.length > 0 && destruido && selo_confere !== false };
}
export function atraso(ultimo, agora, limiteMin = LIMITE_MIN) { const t = Date.parse(ultimo?.quando ?? ""); const min = Number.isFinite(t) ? Math.round((agora - t) / 60000) : null; return { min, ok: min !== null && min <= limiteMin && ultimo.completa === true }; }
