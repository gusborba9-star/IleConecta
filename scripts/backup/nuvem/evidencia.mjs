// Evidências do backup e da restauração, num bucket PRÓPRIO e privado (nunca o do backup). Só tempos, contagens e resultados; nenhum dado de pessoa.
//   evidencia.mjs backup <resumo.json>        grava execucoes/AAAA-MM-DD/HHMMSS.json e estado/ultimo.json
//   evidencia.mjs restauracao <pasta pública> grava restauracoes/AAAA-MM-DD-HHMMSS.json e estado/restauracao.json
//   evidencia.mjs conferir                    reprova se a última cópia passou do limite (segunda vigia, no GitHub)
// A evidência da cópia guarda o sha256 do selo com OUTRA chave e em outro bucket: a restauração compara, e um conjunto forjado por quem roubou só a chave do backup é reprovado.
// Ambiente: EVIDENCIA_ENDPOINT, EVIDENCIA_ACCESS_KEY_ID, EVIDENCIA_SECRET_ACCESS_KEY, EVIDENCIA_BUCKET
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { criarCliente } from "../storage_bytes.mjs";
import { atraso, relatorioFinal, seloConfere } from "./evidencia_regras.mjs";
import { LIMITE_MIN } from "../../../infra/vigia/ritmo.js";
import { classificar, explicar, regiaoDe } from "../b2.mjs";

const carimbo = (iso) => ({ dia: iso.slice(0, 10), hora: iso.slice(11, 19).replace(/:/g, "") });

async function cli([modo, arg], E) {
  const falta = ["EVIDENCIA_ENDPOINT", "EVIDENCIA_ACCESS_KEY_ID", "EVIDENCIA_SECRET_ACCESS_KEY", "EVIDENCIA_BUCKET"].filter((k) => !E[k]); if (falta.length) { console.log(`::error::evidência não gravada; falta: ${falta.join(", ")}`); return 1; }
  const s3 = criarCliente({ endpoint: E.EVIDENCIA_ENDPOINT, accessKeyId: E.EVIDENCIA_ACCESS_KEY_ID, secretAccessKey: E.EVIDENCIA_SECRET_ACCESS_KEY, region: regiaoDe(E.EVIDENCIA_ENDPOINT) }), Bucket = E.EVIDENCIA_BUCKET;
  const grava = (Key, o) => s3.send(new PutObjectCommand({ Bucket, Key, Body: Buffer.from(JSON.stringify(o, null, 1)), ContentType: "application/json" }));
  const ler = (Key) => s3.send(new GetObjectCommand({ Bucket, Key })).then(async (r) => { const p = []; for await (const c of r.Body) p.push(c); return JSON.parse(Buffer.concat(p).toString("utf8")); }, (e) => { if (classificar(e) === "ausente") return null; throw e; });   // só "não existe" vira nulo; fora do ar é erro
  const exec = E.GITHUB_RUN_ID ? `${E.GITHUB_SERVER_URL}/${E.GITHUB_REPOSITORY}/actions/runs/${E.GITHUB_RUN_ID}` : null;
  if (modo === "backup") {
    const r = JSON.parse(readFileSync(arg, "utf8")), c = carimbo(r.quando), o = { conjunto: r.execucao, quando: r.quando, terminou: r.terminou, completa: r.completa === true, selo_sha256: r.selo_sha256 ?? null, alertas: r.alertas ?? null, execucao: exec };
    await grava(`execucoes/${c.dia}/${c.hora}.json`, o); if (o.completa) await grava("estado/ultimo.json", o); console.log("evidência da cópia gravada"); return 0;
  }
  if (modo === "restauracao") {
    const le = (f) => (existsSync(join(arg, f)) ? readFileSync(join(arg, f), "utf8") : null), selo = JSON.parse(le("selo.json") ?? "null"), registro = selo ? await ler(`execucoes/${selo.execucao.slice(0, 17)}.json`) : null, rel = relatorioFinal({ bruto: le("relatorio.json"), isolamento: (le("isolamento.txt") ?? "").trim().split("\n").filter(Boolean), destruido: existsSync(join(arg, "destruido.ok")), execucao: exec, sha: E.GITHUB_SHA, selo_confere: seloConfere(selo, registro) });
    const agora = new Date().toISOString(), c = carimbo(agora), chave = `restauracoes/${c.dia}-${c.hora}.json`, corpo = JSON.stringify(rel, null, 1), h = createHash("sha256").update(corpo).digest("hex");
    await grava(chave, rel); await grava("estado/restauracao.json", { quando: agora, aprovado: rel.aprovado, rpo_minutos: rel.rpo_minutos, rto_segundos: rel.rto_segundos, relatorio: chave, sha256: h });
    const txt = `## Restauração de prova: ${rel.aprovado ? "APROVADA" : "REPROVADA"}\n\n- verificações: ${rel.itens.filter((i) => i.ok).length} de ${rel.itens.length}\n- isolamento provado: ${rel.isolamento.length ? "sim" : "não"}; ambiente destruído: ${rel.destruido ? "sim" : "não"}\n- selo igual ao registrado na hora da cópia: ${rel.selo_confere === null ? "sem registro para comparar" : rel.selo_confere ? "sim" : "NÃO: conjunto forjado ou trocado"}\n- tempo de restauração: ${rel.rto_segundos ?? "?"} s; idade da cópia: ${rel.rpo_minutos ?? "?"} min\n- relatório completo: bucket de evidências, \`${chave}\`\n- sha256: \`${h}\`\n`;
    console.log(txt); if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, txt); return rel.aprovado ? 0 : 1;
  }
  if (modo === "conferir") {
    const u = await ler("estado/ultimo.json");
    const a = atraso(u, Date.now(), Number(E.RPO_MAX_MIN || LIMITE_MIN)); console.log(a.ok ? `última cópia há ${a.min} min: dentro do limite` : `::error::RPO violado: última cópia ${a.min === null ? "inexistente" : `há ${a.min} min`}`); return a.ok ? 0 : 1;
  }
  console.log("modos: backup | restauracao | conferir"); return 2;
}
if (process.argv[1]?.endsWith("evidencia.mjs")) process.exit(await cli(process.argv.slice(2), process.env).catch((e) => { console.log(`::error::evidência: ${explicar(e)}`); return 1; }));
