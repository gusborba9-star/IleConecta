// Consistência da restauração: a cópia baixada é UMA execução inteira, ou nada. Usa os scripts de produção (copiar, selo, baixar) contra um S3 em memória. Sem rede e sem segredos.
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copiar } from "../../scripts/backup/storage_bytes.mjs";
import { baixar } from "../../scripts/backup/nuvem/baixar_copia.mjs";
import { nomeDaParte, nomeDoSelo, nomeDosArquivos, novaExecucao, paraApagar, sha256, execucaoDe } from "../../scripts/backup/conjunto.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 240) : ""}`); if (!c) bad++; };
const md5 = (b) => createHash("md5").update(b).digest("hex"), base = mkdtempSync(join(tmpdir(), "cj-"));
/** S3 em memória: Map "bucket/chave" → Buffer. */
const s3 = (m) => ({ m, send: async (c) => {
  const n = c.constructor.name, i = c.input, k = `${i.Bucket}/${i.Key}`;
  if (n === "ListBucketsCommand") return { Buckets: [...new Set([...m.keys()].map((x) => x.split("/")[0]))].map((Name) => ({ Name })) };
  if (n === "ListObjectsV2Command") return { Contents: [...m].filter(([x]) => x.startsWith(`${i.Bucket}/${i.Prefix ?? ""}`)).map(([x, b]) => ({ Key: x.slice(i.Bucket.length + 1), Size: b.length, ETag: `"${md5(b)}"` })) };
  if (n === "PutObjectCommand") { m.set(k, Buffer.from(i.Body)); return {}; }
  if (!m.has(k)) throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
  if (n === "HeadObjectCommand") return { ContentLength: m.get(k).length, ETag: `"${md5(m.get(k))}"` };
  if (n === "GetObjectCommand") return { Body: [m.get(k)], ContentLength: m.get(k).length, ETag: `"${md5(m.get(k))}"` };
  throw new Error(n);
} });
const falsaCifra = (b) => Buffer.concat([Buffer.from("cifrado:"), b]);
/** Uma execução como o backup_horario faz, podendo parar depois de uma etapa: db, partes, arquivos ou inteira. */
async function execucao({ dst, src, agora, ate = "inteira", pre = "p", cifrar = falsaCifra }) {
  const e = novaExecucao(agora), partes = {}, P = pre ? `${pre}/` : "";
  for (const p of ["db", "schema", "complementos"]) { const b = Buffer.from(`${p} da execução ${e}`); partes[p] = { nome: nomeDaParte(p, e), cifrado_sha256: sha256(b) }; dst.m.set(`bk/${P}${partes[p].nome}`, b); if (ate === "db") return { e }; }
  if (ate === "partes") return { e };
  const a = await copiar({ src, dst, destinoBucket: "bk", prefixo: pre, agora, cifrar, execucao: e });
  if (ate === "arquivos") return { e };
  const h = sha256(Buffer.from(e)), selo = { versao: 2, execucao: e, prefixo: pre, partes, arquivos: { nome: nomeDosArquivos(e), sha256: a.manifesto_sha256 }, quando: agora.toISOString(), dump_sha256: h, schema_sha256: h, complementos_sha256: h };
  dst.m.set(`bk/${P}${nomeDoSelo(e)}`, Buffer.from(JSON.stringify(selo))); return { e, selo };
}
const T = Date.parse("2026-12-25T12:00:00Z"), em = (s) => new Date(T + s * 1000); let nd = 0;
const tenta = async (dst, pre = "p") => { const dir = join(base, `d${nd++}`); try { const r = await baixar({ s3: dst, bucket: "bk", prefixo: pre, dir }); return { ...r, dir, arqs: readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, f)).isFile()) }; } catch (e) { return { erro: e.message }; } };
/** Tudo o que veio é da execução esperada: nomes, conteúdo e lista de arquivos. */
const soDela = (r, e) => !r.erro && r.execucao === e && r.arqs.filter((f) => !/^storage(-versoes)?\//.test(f)).every((f) => execucaoDe(f) === e) && r.arqs.filter((f) => /^(db|schema|complementos)\//.test(f)).length === 3 && r.arqs.filter((f) => /^(db|schema|complementos)\//.test(f)).every((f) => readFileSync(join(r.dir, f), "utf8").endsWith(e)) && JSON.parse(readFileSync(join(r.dir, nomeDosArquivos(e)))).execucao === e;
const mundo = () => ({ dst: s3(new Map()), src: s3(new Map([["fotos/a.png", randomBytes(900)], ["fotos/b/c.png", randomBytes(30)], ["docs/vazio", Buffer.alloc(0)]])) });

// ---- duas execuções próximas: uma incompleta, outra completa, em todas as ordens e em todos os pontos de parada ----
for (const ate of ["db", "partes", "arquivos"]) {
  { const w = mundo(); await execucao({ ...w, agora: em(0), ate }); w.src.m.set("fotos/a.png", randomBytes(901)); const b = await execucao({ ...w, agora: em(20) }), r = await tenta(w.dst); ok(`incompleta (parou em ${ate}) e, 20 s depois, completa: vem só a completa`, soDela(r, b.e) && r.incompletasMaisNovas === 0, r.erro); }
  { const w = mundo(), a = await execucao({ ...w, agora: em(0) }); w.src.m.set("fotos/a.png", randomBytes(901)); await execucao({ ...w, agora: em(20), ate }); const r = await tenta(w.dst); ok(`completa e, 20 s depois, incompleta (parou em ${ate}): vem só a completa, e a outra é avisada`, soDela(r, a.e) && r.incompletasMaisNovas === 1, r.erro); }
  { const w = mundo(), a = await execucao({ ...w, agora: em(0) }); await execucao({ ...w, agora: em(0), ate }); const r = await tenta(w.dst); ok(`no MESMO segundo, completa e incompleta (parou em ${ate}): sem mistura e sem sobrescrever`, soDela(r, a.e), r.erro); }
}
{ const w = mundo(); w.src.m.set("fotos/a.png", Buffer.from("versão 1")); const a = await execucao({ ...w, agora: em(0) }); w.src.m.set("fotos/a.png", Buffer.from("versão 2")); const b = await execucao({ ...w, agora: em(20) }), r = await tenta(w.dst);
  const l = JSON.parse(readFileSync(join(r.dir, nomeDosArquivos(b.e)))), x = l.buckets.flatMap((y) => y.objetos).filter((o) => o.chave === "a.png").at(-1); ok("duas completas: vem a segunda, com os arquivos dela", soDela(r, b.e) && a.e !== b.e && readFileSync(join(r.dir, x.destino.slice(2)), "utf8") === "cifrado:versão 2"); }
{ const w = mundo(); await execucao({ ...w, agora: em(0), ate: "arquivos" }); ok("só execuções incompletas: nada é baixado", /nenhum conjunto completo/.test((await tenta(w.dst)).erro)); }

// ---- pedaços trocados entre execuções, com nomes ou selos adulterados ----
const trocar = async (nome, f, motivo) => { const w = mundo(), a = await execucao({ ...w, agora: em(0) }); w.src.m.set("fotos/a.png", randomBytes(901)); const b = await execucao({ ...w, agora: em(20) }); const S = `bk/p/${nomeDoSelo(b.e)}`, selo = JSON.parse(w.dst.m.get(S)); await f({ m: w.dst.m, a, b, selo, grava: () => w.dst.m.set(S, Buffer.from(JSON.stringify(selo))) }); const r = await tenta(w.dst); ok(nome, motivo.test(r.erro ?? ""), r.erro ?? "ACEITOU"); };
for (const p of ["db", "schema", "complementos"]) {
  await trocar(`${p} da execução anterior no lugar do atual: recusado pelo hash`, ({ m, a, b }) => m.set(`bk/p/${nomeDaParte(p, b.e)}`, m.get(`bk/p/${nomeDaParte(p, a.e)}`)), /não é o que foi selado/);
  await trocar(`selo que aponta para o ${p} de outra execução: recusado`, ({ a, selo, grava }) => { selo.partes[p] = a.selo.partes[p]; grava(); }, /não pertence a esta execução/);
  await trocar(`${p} ausente: recusado`, ({ m, b }) => m.delete(`bk/p/${nomeDaParte(p, b.e)}`), /NoSuchKey/);
}
await trocar("lista de arquivos da execução anterior no lugar da atual: recusada pelo hash", ({ m, a, b }) => m.set(`bk/p/${nomeDosArquivos(b.e)}`, m.get(`bk/p/${nomeDosArquivos(a.e)}`)), /storage-manifest não é o que foi selado/);
await trocar("lista de outra execução, mesmo com o hash dela no selo: recusada pelo identificador interno", ({ m, a, b, selo, grava }) => { const l = m.get(`bk/p/${nomeDosArquivos(a.e)}`); m.set(`bk/p/${nomeDosArquivos(b.e)}`, l); selo.arquivos.sha256 = sha256(l); grava(); }, /é de outra execução/);
await trocar("selo que aponta para a lista de outra execução: recusado", ({ a, selo, grava }) => { selo.arquivos = a.selo.arquivos; grava(); }, /não pertence a esta execução/);
await trocar("selo de uma execução gravado com o nome de outra: recusado", ({ a, b, m }) => m.set(`bk/p/${nomeDoSelo(b.e)}`, m.get(`bk/p/${nomeDoSelo(a.e)}`)), /manifesto é de outra execução/);
await trocar("selo sem a lista de arquivos: recusado", ({ selo, grava }) => { selo.arquivos = null; grava(); }, /lista de arquivos/);
await trocar("selo no formato antigo, associado só por horário: recusado", ({ selo, grava }) => { delete selo.execucao; delete selo.versao; grava(); }, /outra execução/);
await trocar("arquivo do Storage corrompido: recusado", ({ m }) => m.set("bk/p/storage/fotos/b/c.png.age", Buffer.from("outro")), /não é o que foi selado/);
await trocar("conjunto copiado para outro destino: recusado", ({ selo, grava }) => { selo.prefixo = "outro"; grava(); }, /outro destino/);
{ const w = mundo(), a = await execucao({ ...w, agora: em(0) }); w.dst.m.set("bk/p/manifest/2026-12-25/1200.json", Buffer.from("{}")); w.dst.m.set("bk/p/storage-manifest/2026-12-25/120010.json", Buffer.from("{}")); ok("nomes fora do padrão são ignorados, não adivinhados", soDela(await tenta(w.dst), a.e)); }
{ const w = mundo(), a = await execucao({ ...w, agora: em(0), pre: "" }); ok("destino sem prefixo também funciona", soDela(await tenta(w.dst, ""), a.e)); }
{ const w = mundo(); const e = novaExecucao(em(0)); await copiar({ ...w, destinoBucket: "bk", prefixo: "p", agora: em(0), cifrar: falsaCifra, execucao: e }); const x = await copiar({ ...w, destinoBucket: "bk", prefixo: "p", agora: em(0), cifrar: falsaCifra, execucao: e }).catch((z) => z.message); ok("o identificador de uma execução não é reutilizado", /já existe uma lista/.test(x)); }

// ---- retenção: depois de limpar, todo selo que resta tem o conjunto inteiro ----
{ const w = mundo(); let k = 0; for (let h = 0; h < 96; h += 1) await execucao({ ...w, agora: em(-h * 3600), ate: k++ % 5 === 2 ? "partes" : "inteira" });
  const nomes = () => [...w.dst.m.keys()].map((x) => x.slice(5)).filter((x) => /^(manifest|db|schema|complementos)\//.test(x)), ap = paraApagar(nomes(), em(60)), antes = nomes().length; let inteiro = true;
  const confere = () => { const n = new Set(nomes()); return [...n].filter((x) => x.startsWith("manifest/")).every((x) => ["db", "schema", "complementos"].every((p) => n.has(nomeDaParte(p, execucaoDe(x))))); };
  for (const x of ap) { w.dst.m.delete(`bk/p/${x}`); if (!confere()) inteiro = false; }   // confere a CADA exclusão: uma queda no meio também não deixa selo quebrado
  const dias = new Set(nomes().filter((x) => x.startsWith("manifest/")).map((x) => x.slice(9, 19))); ok("retenção com execuções incompletas no meio: nenhum selo fica sem os pedaços, em nenhum momento, e todo dia mantém um conjunto", inteiro && ap.length > 0 && ap.length < antes && ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"].every((d) => dias.has(d)), `${antes} → ${nomes().length}`);
  ok("depois da retenção a restauração continua funcionando", !(await tenta(w.dst)).erro); }
rmSync(base, { recursive: true, force: true });
console.log(`\n${total - bad}/${total} verificações passaram`); process.exit(bad ? 1 : 0);
