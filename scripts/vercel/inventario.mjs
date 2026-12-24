// Monta o inventário de deployments e aliases a partir de respostas JSON da API da Vercel já salvas (somente leitura; não fala com a rede).
// Uso: node scripts/vercel/inventario.mjs <saida.csv> <deployments*.json> <aliases*.json> ...   (as páginas podem vir em qualquer ordem e se sobrepor)
// Regras de segurança: `proposta_exclusao` = 1 SÓ para preview criado antes da #413 (que tem a URL de produção no pacote), que não é a produção atual e não tem alias de domínio.
// Deployment de PRODUÇÃO antigo nunca é proposto para exclusão: é o ponto de retorno (rollback); a contenção dele é a Vercel Authentication.
import { readFileSync, writeFileSync } from "node:fs";
export const CORTE_413 = Date.parse("2026-12-18T12:38:41Z");
export const DOMINIOS = new Set(["ileconecta.com.br", "www.ileconecta.com.br", "ile-conecta.vercel.app", "ile-conecta-gustavo-borba-s-projects.vercel.app"]);
export function montar(deps, aliases) {
  const D = new Map(deps.map((d) => [d.id, d])), A = new Map(aliases.map((a) => [a.uid, a])), porDep = new Map();
  for (const a of A.values()) porDep.set(a.deploymentId, [...(porDep.get(a.deploymentId) ?? []), a.alias]);
  const atual = [...A.values()].find((a) => a.alias === "ileconecta.com.br")?.deploymentId;
  if (!atual || !D.has(atual)) throw new Error("não achei o deployment atual de produção: inventário incompleto, nada é proposto");
  const linhas = [...D.values()].sort((x, y) => y.created - x.created).map((d) => {
    const al = porDep.get(d.id) ?? [], prod = d.target === "production", antigo = d.created < CORTE_413, dominio = al.some((x) => DOMINIOS.has(x));
    const classe = d.id === atual ? "producao_atual" : prod ? (antigo ? "producao_historica_sem_guarda" : "producao_historica") : antigo ? "preview_sem_guarda" : "preview_com_guarda";
    return { id: d.id, alvo: prod ? "production" : "preview", criado_utc: new Date(d.created).toISOString().slice(0, 16).replace("T", " "), estado: d.state, sha: (d.meta?.githubCommitSha ?? "").slice(0, 7), anterior_a_413: +antigo,
      qtd_aliases: al.length, atual_producao: +(d.id === atual), alias_de_dominio: +dominio, proposta_exclusao: +(classe === "preview_sem_guarda" && !dominio), classe };
  });
  const orfaos = [...A.values()].filter((a) => !D.has(a.deploymentId)), n = (c) => linhas.filter((l) => l.classe === c).length;
  return { linhas, resumo: { deployments: linhas.length, producao: linhas.filter((l) => l.alvo === "production").length, previews: linhas.filter((l) => l.alvo === "preview").length, preview_sem_guarda: n("preview_sem_guarda"), preview_com_guarda: n("preview_com_guarda"),
    producao_historica_sem_guarda: n("producao_historica_sem_guarda"), producao_historica: n("producao_historica"), propostas: linhas.filter((l) => l.proposta_exclusao).length, aliases: A.size, aliases_orfaos: orfaos.length, aliases_de_dominio: [...A.values()].filter((a) => DOMINIOS.has(a.alias)).length, atual } };
}
if (process.argv[1]?.endsWith("inventario.mjs")) {
  const [, , saida, ...arqs] = process.argv, deps = [], al = [];
  for (const f of arqs) { const j = JSON.parse(readFileSync(f, "utf8")), r = j.result ?? j; if (r.deployments) deps.push(...(r.deployments.deployments ?? r.deployments)); if (r.aliases) al.push(...r.aliases); }
  const { linhas, resumo } = montar(deps, al), cols = Object.keys(linhas[0]);
  writeFileSync(saida, [cols.join(","), ...linhas.map((l) => cols.map((c) => l[c]).join(","))].join("\n") + "\n"); console.log(JSON.stringify(resumo, null, 1));
}
