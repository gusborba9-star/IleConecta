// CONJUNTO de backup: os quatro pedaços de UMA execução (dump, esquema, complementos e lista de arquivos do Storage), presos por identificador e por hash.
// Identificador = AAAA-MM-DD/HHMMSS-<16 hex aleatórios>: está no NOME de cada pedaço, DENTRO da lista de arquivos e no manifesto.
// O manifesto (manifest/<execução>.json) é o SELO: só é gravado no fim, com tudo enviado e conferido, e leva o sha256 de cada pedaço como está no destino.
// Sem selo, a execução não existe para a restauração. Nada é associado por proximidade de horário.
import { createHash, randomBytes } from "node:crypto";

export const EXECUCAO = /^\d{4}-\d{2}-\d{2}\/\d{6}-[0-9a-f]{16}$/;
export const PARTES = { db: "dump.age", schema: "sql.age", complementos: "sql.age" };
export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const novaExecucao = (agora, aleatorio = randomBytes(8)) => { const i = agora.toISOString(); return `${i.slice(0, 10)}/${i.slice(11, 19).replace(/:/g, "")}-${aleatorio.toString("hex")}`; };
export const nomeDaParte = (parte, execucao) => `${parte}/${execucao}.${PARTES[parte]}`;
export const nomeDosArquivos = (execucao) => `storage-manifest/${execucao}.json`;
export const nomeDoSelo = (execucao) => `manifest/${execucao}.json`;
/** Execução a que pertence um caminho (com ou sem a pasta da parte); null se o nome não for de um conjunto. */
export const execucaoDe = (caminho) => { const m = /(?:^|\/)(\d{4}-\d{2}-\d{2}\/\d{6}-[0-9a-f]{16})\.(?:json|dump\.age|sql\.age)$/.exec(String(caminho)); return m ? m[1] : null; };
export const quandoDe = (execucao) => Date.parse(`${execucao.slice(0, 10)}T${execucao.slice(11, 13)}:${execucao.slice(13, 15)}:${execucao.slice(15, 17)}Z`);
/** Conjunto com data adiante do relógio não é nosso: aceito, seria "o mais novo" para sempre. */
export const FOLGA_RELOGIO = 10 * 60000;
/** "DEST:bucket/a/b" → "a/b" (vazio se não houver). */
export const prefixoDoRemoto = (remoto) => String(remoto).replace(/^[^:]*:/, "").replace(/\/+$/, "").split("/").slice(1).join("/");

/** Reprova (com o motivo) um selo que não descreva um conjunto inteiro da execução que o nome dele declara. */
export function conferirSelo(selo, execucao) {
  const erro = (t) => { throw new Error(`conjunto recusado: ${t}`); }, hex = (x) => /^[0-9a-f]{64}$/.test(String(x ?? ""));
  if (!EXECUCAO.test(execucao)) erro("nome fora do padrão");
  if (selo?.versao !== 2 || selo.execucao !== execucao) erro("o manifesto é de outra execução");
  for (const p of Object.keys(PARTES)) if (selo.partes?.[p]?.nome !== nomeDaParte(p, execucao) || !hex(selo.partes[p].cifrado_sha256)) erro(`${p} não pertence a esta execução`);
  if (![selo.dump_sha256, selo.schema_sha256, selo.complementos_sha256].every(hex)) erro("faltam os hashes do conteúdo");
  if (selo.arquivos?.nome !== nomeDosArquivos(execucao) || !hex(selo.arquivos.sha256)) erro("a lista de arquivos do Storage não pertence a esta execução");
  // destino com versões (B2): cada pedaço é baixado pela versão anotada aqui; sem ela, quem grava por cima escolheria o que se restaura
  if (selo.travado && ![...Object.values(selo.partes), selo.arquivos].every((x) => /^[\w.-]{8,200}$/.test(String(x.versao_id ?? "")))) erro("falta a versão de um pedaço");
  return selo;
}
/** A lista de arquivos tem de ser exatamente a selada, e declarar por dentro a mesma execução. */
export function conferirArquivos(corpo, selo) {
  if (sha256(corpo) !== selo.arquivos.sha256) throw new Error("conjunto recusado: a lista de arquivos não é a que foi selada");
  const l = JSON.parse(corpo.toString("utf8"));
  if (l.execucao !== selo.execucao) throw new Error("conjunto recusado: a lista de arquivos é de outra execução");
  if (!l.cifrado) throw new Error("conjunto recusado: arquivos sem cifra");
  for (const b of l.buckets) for (const o of b.objetos) { if (o.acao === "falha") throw new Error("conjunto recusado: há arquivo que não foi copiado"); if (o.acao !== "original_preservado" && !/^[0-9a-f]{64}$/.test(String(o.destino_sha256 ?? ""))) throw new Error("conjunto recusado: arquivo sem hash"); }
  return l;
}
/** O selo mais novo é o escolhido. Execuções posteriores sem selo são contadas, nunca usadas. */
export function escolher(selos, partes) {
  const l = selos.map(execucaoDe).filter(Boolean).sort(), execucao = l.at(-1) ?? null;
  const sem = new Set(partes.map(execucaoDe).filter((e) => e && !l.includes(e) && (!execucao || e > execucao)));
  return { execucao, incompletasMaisNovas: sem.size };
}
/** Retenção por CONJUNTO: selados das últimas 48 h; depois o primeiro selado de cada dia (UTC), por 30 dias. Execução sem selo sai depois de 48 h. Devolve quem fica: (execução) → true/false. */
export function manter(caminhos, agora) {
  const idadeH = (e) => (agora.getTime() - quandoDe(e)) / 3600000, primeiro = {};
  for (const e of [...new Set(caminhos.filter((p) => p.startsWith("manifest/")).map(execucaoDe).filter(Boolean))].sort()) primeiro[e.slice(0, 10)] ??= e;
  return (e) => idadeH(e) <= 48 || (idadeH(e) <= 24 * 30 && primeiro[e.slice(0, 10)] === e);
}
/** O que a limpeza retira. O selo sai antes dos pedaços: nunca sobra selo de conjunto desfeito. */
export function paraApagar(caminhos, agora) {
  const fica = manter(caminhos, agora);
  return caminhos.filter((p) => { const e = execucaoDe(p); return e && Number.isFinite(quandoDe(e)) && !fica(e); }).sort((a, b) => b.startsWith("manifest/") - a.startsWith("manifest/") || (a < b ? -1 : 1));
}
