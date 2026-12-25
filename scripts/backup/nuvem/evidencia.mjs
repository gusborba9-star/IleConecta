// Evidências do backup e da restauração, num bucket PRÓPRIO e privado (nunca o do backup). Só tempos, contagens e resultados; nenhum dado de pessoa.
//   evidencia.mjs backup <resumo.json>        grava execucoes/AAAA-MM-DD/HHMMSS.json e estado/ultimo.json
//   evidencia.mjs restauracao <pasta pública> grava restauracoes/AAAA-MM-DD-HHMMSS.json e estado/restauracao.json
//   evidencia.mjs conferir                    reprova se a última cópia passou do limite (segunda vigia, no GitHub)
// Ambiente: EVIDENCIA_ENDPOINT, EVIDENCIA_ACCESS_KEY_ID, EVIDENCIA_SECRET_ACCESS_KEY, EVIDENCIA_BUCKET, EVIDENCIA_REGION
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { criarCliente } from "../storage_bytes.mjs";

const carimbo = (iso) => ({ dia: iso.slice(0, 10), hora: iso.slice(11, 19).replace(/:/g, "") });
/** Tira de um texto de erro o que poderia carregar conteúdo de linha do banco. */
export const semConteudo = (t) => String(t ?? "").split("\n").filter((l) => !/^(CONTEXT|DETAIL|HINT|LINE|QUERY|STATEMENT)\b|COPY \w+, line/i.test(l.trim())).join(" ").replace(/'[^']*'|"[^"]*@[^"]*"/g, "'…'").replace(/\S+@\S+/g, "…").slice(0, 300);
export function relatorioFinal({ bruto, isolamento, destruido, execucao, sha }) {
  const r = bruto ? JSON.parse(bruto) : { itens: [], aprovado: false, motivo: "a restauração não chegou a produzir relatório" };
  const itens = (r.itens ?? []).map((i) => ({ criterio: String(i.criterio).slice(0, 4), nome: String(i.nome).slice(0, 200), ok: i.ok === true, detalhe: semConteudo(i.detalhe) }));
  return { versao: 1, inicio: r.inicio ?? null, copia_de: r.backup ?? null, conjunto: r.execucao ?? null, rpo_minutos: r.rpo_minutos ?? null, rto_segundos: r.rto_segundos ?? null, itens, isolamento, destruido, codigo: sha ?? null, execucao: execucao ?? null,
    motivo: r.motivo, aprovado: r.aprovado === true && itens.length > 0 && itens.every((i) => i.ok) && isolamento.length > 0 && destruido };
}
export function atraso(ultimo, agora, limiteMin = 90) { const t = Date.parse(ultimo?.quando ?? ""); const min = Number.isFinite(t) ? Math.round((agora - t) / 60000) : null; return { min, ok: min !== null && min <= limiteMin && ultimo.completa === true }; }

async function cli([modo, arg], E) {
  const falta = ["EVIDENCIA_ENDPOINT", "EVIDENCIA_ACCESS_KEY_ID", "EVIDENCIA_SECRET_ACCESS_KEY", "EVIDENCIA_BUCKET"].filter((k) => !E[k]); if (falta.length) { console.log(`::error::evidência não gravada; falta: ${falta.join(", ")}`); return 1; }
  const s3 = criarCliente({ endpoint: E.EVIDENCIA_ENDPOINT, accessKeyId: E.EVIDENCIA_ACCESS_KEY_ID, secretAccessKey: E.EVIDENCIA_SECRET_ACCESS_KEY, region: E.EVIDENCIA_REGION || "auto" }), Bucket = E.EVIDENCIA_BUCKET;
  const grava = (Key, o) => s3.send(new PutObjectCommand({ Bucket, Key, Body: Buffer.from(JSON.stringify(o, null, 1)), ContentType: "application/json" }));
  const exec = E.GITHUB_RUN_ID ? `${E.GITHUB_SERVER_URL}/${E.GITHUB_REPOSITORY}/actions/runs/${E.GITHUB_RUN_ID}` : null;
  if (modo === "backup") {
    const r = JSON.parse(readFileSync(arg, "utf8")), c = carimbo(r.quando), o = { conjunto: r.execucao, quando: r.quando, terminou: r.terminou, completa: r.completa === true, execucao: exec };
    await grava(`execucoes/${c.dia}/${c.hora}.json`, o); if (o.completa) await grava("estado/ultimo.json", o); console.log("evidência da cópia gravada"); return 0;
  }
  if (modo === "restauracao") {
    const le = (f) => (existsSync(join(arg, f)) ? readFileSync(join(arg, f), "utf8") : null), rel = relatorioFinal({ bruto: le("relatorio.json"), isolamento: (le("isolamento.txt") ?? "").trim().split("\n").filter(Boolean), destruido: existsSync(join(arg, "destruido.ok")), execucao: exec, sha: E.GITHUB_SHA });
    const agora = new Date().toISOString(), c = carimbo(agora), chave = `restauracoes/${c.dia}-${c.hora}.json`, corpo = JSON.stringify(rel, null, 1), h = createHash("sha256").update(corpo).digest("hex");
    await grava(chave, rel); await grava("estado/restauracao.json", { quando: agora, aprovado: rel.aprovado, rpo_minutos: rel.rpo_minutos, rto_segundos: rel.rto_segundos, relatorio: chave, sha256: h });
    const txt = `## Restauração de prova: ${rel.aprovado ? "APROVADA" : "REPROVADA"}\n\n- verificações: ${rel.itens.filter((i) => i.ok).length} de ${rel.itens.length}\n- isolamento provado: ${rel.isolamento.length ? "sim" : "não"}; ambiente destruído: ${rel.destruido ? "sim" : "não"}\n- tempo de restauração: ${rel.rto_segundos ?? "?"} s; idade da cópia: ${rel.rpo_minutos ?? "?"} min\n- relatório completo: bucket de evidências, \`${chave}\`\n- sha256: \`${h}\`\n`;
    console.log(txt); if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, txt); return rel.aprovado ? 0 : 1;
  }
  if (modo === "conferir") {
    const u = await s3.send(new GetObjectCommand({ Bucket, Key: "estado/ultimo.json" })).then(async (r) => { const p = []; for await (const c of r.Body) p.push(c); return JSON.parse(Buffer.concat(p).toString("utf8")); }, () => null);
    const a = atraso(u, Date.now(), Number(E.RPO_MAX_MIN || 90)); console.log(a.ok ? `última cópia há ${a.min} min: dentro do limite` : `::error::RPO violado: última cópia ${a.min === null ? "inexistente" : `há ${a.min} min`}`); return a.ok ? 0 : 1;
  }
  console.log("modos: backup | restauracao | conferir"); return 2;
}
if (process.argv[1]?.endsWith("evidencia.mjs")) process.exit(await cli(process.argv.slice(2), process.env).catch((e) => { console.log(`::error::evidência: ${String(e.name ?? "")} ${String(e.message ?? e).slice(0, 160)}`); return 1; }));
