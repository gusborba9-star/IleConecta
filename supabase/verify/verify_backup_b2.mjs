// Destino Backblaze B2 com o cliente S3 REAL (SDK da AWS) contra o emulador que tem versões, trava, permissões por chave e limites: integração e ataques.
// O que NÃO se prova aqui está em docs/governanca/BACKUP_B2.md (só uma conta B2 real responde).  Pré-requisito: npm ci --prefix scripts/backup
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, PutObjectRetentionCommand } from "../../scripts/backup/node_modules/@aws-sdk/client-s3/dist-cjs/index.js";
import { emulador, configPadrao } from "../../scripts/backup/emulador_b2.mjs";
import { abrirDestino } from "../../scripts/backup/destino.mjs";
import { copiar, criarCliente, gravarTravado, listarVersoes, restaurar, verificar } from "../../scripts/backup/storage_bytes.mjs";
import { baixar } from "../../scripts/backup/nuvem/baixar_copia.mjs";
import { CONJUNTO, entrar } from "../../scripts/backup/b2.mjs";
import { nomeDaParte, nomeDoSelo, nomeDosArquivos, novaExecucao, paraApagar, sha256 } from "../../scripts/backup/conjunto.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d && !c ? " — " + String(d).slice(0, 300) : ""}`); if (!c) bad++; };
const DIA = 86400000, base = mkdtempSync(join(tmpdir(), "b2v-")), falha = (p) => Promise.resolve().then(p).then(() => null, (e) => e), cifrar = (b) => Buffer.concat([Buffer.from("cifrado:"), b]), decifrar = (b) => b.subarray(8);
/** Origem (o Storage do Supabase) em memória. */
const origem = (m) => ({ m, send: async (c) => { const n = c.constructor.name, i = c.input, { createHash } = await import("node:crypto"), md5 = (b) => `"${createHash("md5").update(b).digest("hex")}"`;
  if (n === "ListBucketsCommand") return { Buckets: [...new Set([...m.keys()].map((x) => x.split("/")[0]))].map((Name) => ({ Name })) };
  if (n === "ListObjectsV2Command") return { Contents: [...m].filter(([x]) => x.startsWith(`${i.Bucket}/${i.Prefix ?? ""}`)).map(([x, b]) => ({ Key: x.slice(i.Bucket.length + 1), Size: b.length, ETag: md5(b) })) };
  if (n === "GetObjectCommand") return { Body: [m.get(`${i.Bucket}/${i.Key}`)], ContentType: "image/png" }; throw new Error(n); } });
const arquivos = () => new Map([["fotos/a.png", randomBytes(900)], ["fotos/b c/ação (1).png", randomBytes(30)], ["docs/vazio", Buffer.alloc(0)]]);
const E = (e, k = "copia") => ({ BACKUP_RCLONE_REMOTE: "DEST:bkp", BACKUP_DEST_ENDPOINT: e.url, BACKUP_DEST_ACCESS_KEY_ID: `id-${k}`, BACKUP_DEST_SECRET_ACCESS_KEY: `segredo-${k}` });
const cli = (e, k) => criarCliente({ endpoint: e.url, accessKeyId: `id-${k}`, secretAccessKey: `segredo-${k}` });
/** Uma execução completa, com as mesmas peças que backup_horario usa. */
async function copia(e, src, { selar = true } = {}) {
  const d = await abrirDestino(E(e)), agora = new Date(e.agora()), x = novaExecucao(agora), primeiroDoDia = !(await d.caminhos("manifest/")).some((p) => p.includes(x.slice(0, 11))), partes = {};
  for (const p of ["db", "schema", "complementos"]) { const b = Buffer.from(`${p} de ${x}`), g = await d.enviar(nomeDaParte(p, x), b, { agora, primeiroDoDia }); partes[p] = { nome: nomeDaParte(p, x), cifrado_sha256: sha256(b), versao_id: g.versao }; }
  const m = await copiar({ src, dst: d.s3, destinoBucket: "bkp", agora, cifrar, execucao: x, travar: true }), v = await verificar({ src, dst: d.s3, destinoBucket: "bkp", manifesto: m.manifesto, manifestoVersao: m.manifesto_versao }), h = sha256(x);
  if (selar && !m.resumo.falhas && !v.problemas.length) await d.enviar(nomeDoSelo(x), Buffer.from(JSON.stringify({ versao: 2, execucao: x, travado: true, prefixo: "", partes, arquivos: { nome: nomeDosArquivos(x), sha256: m.manifesto_sha256, versao_id: m.manifesto_versao }, quando: agora.toISOString(), dump_sha256: h, schema_sha256: h, complementos_sha256: h })), { agora, primeiroDoDia });
  return { d, x, m, v, agora };
}
let nd = 0; const traz = async (e, o = {}) => { const dir = join(base, `d${nd++}`); try { return { ...await baixar({ s3: cli(e, "leitura"), bucket: "bkp", prefixo: "", dir, versoes: true, agora: new Date(e.agora()), ...o }), dir }; } catch (x) { return { erro: x.message }; } };
const integra = (r, c, src) => !r.erro && r.execucao === c.x && [...src.m].every(([k, b]) => readFileSync(join(r.dir, "storage", `${k}.age`)).equals(cifrar(b))) && readFileSync(join(r.dir, nomeDaParte("db", c.x)), "utf8") === `db de ${c.x}`;
const novo = async () => ({ e: await emulador(), src: origem(arquivos()) });

// ---- caminho normal ----
{ const { e, src } = await novo(), c = await copia(e, src), vs = e.versoes("bkp");
  ok("cópia completa: 3 arquivos, conferidos, nada faltando", c.m.resumo.copiados === 3 && !c.m.resumo.falhas && c.v.conferidos === 3 && !c.v.problemas.length, JSON.stringify([c.m.resumo, c.v]));
  ok("tudo o que foi gravado está travado em COMPLIANCE", vs.length === 8 && vs.every((v) => v.modo === "COMPLIANCE"), JSON.stringify(vs));
  ok("o primeiro conjunto do dia e os arquivos: 30 dias", vs.every((v) => Math.round((v.ate - e.agora()) / DIA) === 30));
  e.est.desvio += 60000; const c2 = await copia(e, src), dbs = e.versoes("bkp", nomeDaParte("db", c2.x)); ok("o segundo conjunto do dia: 2 dias; nenhum arquivo reenviado", (c.x.slice(0, 10) !== c2.x.slice(0, 10) || Math.round((dbs[0].ate - e.agora()) / DIA) === 2) && c2.m.resumo.copiados === 0 && c2.m.resumo.ignorados === 3);
  ok("nenhum pedido de apagar partiu do código", !e.est.pedidos.some((p) => /Delete/.test(p.op)));
  const r = await traz(e); ok("restauração traz o conjunto mais novo, íntegro", integra(r, c2, src), r.erro); const r1 = await traz(e, { conjunto: c.x }); ok("e um anterior, quando pedido pelo nome", integra(r1, c, src), r1.erro); ok("nome inexistente ou malformado é recusado", /não existe ou não foi selado/.test((await traz(e, { conjunto: "../../x" })).erro) && /não existe/.test((await traz(e, { conjunto: `${c.x.slice(0, -1)}${c.x.endsWith("0") ? 1 : 0}` })).erro));
  const alvoM = new Map(), alvo = { send: async (k) => { if (k.constructor.name === "PutObjectCommand") alvoM.set(`${k.input.Bucket}/${k.input.Key}`, Buffer.from(k.input.Body)); return {}; } }, re = await restaurar({ dst: cli(e, "leitura"), destinoBucket: "bkp", alvo, manifesto: c2.m.manifesto, manifestoVersao: c2.m.manifesto_versao, incluirVersoes: true, criarBuckets: false, decifrar }); ok("os bytes voltam idênticos à origem", re.restaurados === 3 && [...src.m].every(([k, b]) => alvoM.get(k)?.equals(b)), JSON.stringify(re));
  const s = await c2.d.vigiar(new Date(e.agora())); ok("sem ataque, nenhum alerta", !s.sobrepostas && !s.escondidas && !s.futuras, JSON.stringify(s)); await e.fechar(); }

// ---- quem roubou a chave de gravação ----
{ const { e, src } = await novo(), c = await copia(e, src), ruim = cli(e, "copia"), k = nomeDaParte("db", c.x), vid = e.versoes("bkp", k)[0].id, s = await entrar({ endpoint: e.url, id: "id-copia", segredo: "segredo-copia" });
  ok("não apaga versão", (await falha(() => ruim.send(new DeleteObjectCommand({ Bucket: "bkp", Key: k, VersionId: vid }))))?.$metadata?.httpStatusCode === 403);
  ok("não encurta nem troca a trava", (await falha(() => ruim.send(new PutObjectRetentionCommand({ Bucket: "bkp", Key: k, VersionId: vid, Retention: { Mode: "COMPLIANCE", RetainUntilDate: new Date(e.agora() + 1000) } }))))?.$metadata?.httpStatusCode === 403 && (await falha(() => ruim.send(new PutObjectRetentionCommand({ Bucket: "bkp", Key: k, VersionId: vid, BypassGovernanceRetention: true, Retention: { Mode: "GOVERNANCE", RetainUntilDate: new Date(e.agora() + 99 * DIA) } }))))?.$metadata?.httpStatusCode === 403);
  ok("não alcança o bucket de evidências", (await falha(() => ruim.send(new GetObjectCommand({ Bucket: "evid", Key: "estado/ultimo.json" }))))?.$metadata?.httpStatusCode === 403);
  for (const p of e.visiveis("bkp")) await s.esconder(p);
  ok("escondeu TUDO: a listagem comum fica vazia, e a restauração traz tudo mesmo assim", e.visiveis("bkp").length === 0 && integra(await traz(e), c, src)); const a = await c.d.vigiar(new Date(e.agora())); ok("e o próximo backup acusa os 8 sumiços", a.escondidas === 8, JSON.stringify(a));
  e.est.desvio += 60000; const c2 = await copia(e, src); ok("o próximo backup continua íntegro e não reenvia à toa", c2.m.resumo.copiados === 0 && !c2.v.problemas.length && integra(await traz(e), c2, src), JSON.stringify([c2.m.resumo, c2.v]));
  for (const p of ["storage/fotos/a.png.age", nomeDaParte("db", c2.x), nomeDoSelo(c2.x), nomeDosArquivos(c2.x)]) await ruim.send(new PutObjectCommand({ Bucket: "bkp", Key: p, Body: Buffer.from("lixo do invasor") }));
  ok("gravou lixo por cima de arquivo, dump, selo e lista: a restauração usa as versões seladas", integra(await traz(e), c2, src)); ok("e o alerta conta as 4 sobreposições", (await c.d.vigiar(new Date(e.agora()))).sobrepostas === 4);
  e.est.desvio += 60000; const c3 = await copia(e, src); ok("o backup seguinte não é travado pelo lixo", !c3.m.resumo.falhas && !c3.v.problemas.length && integra(await traz(e), c3, src), JSON.stringify(c3.v));
  const fut = "2099-01-01/000000-0123456789abcdef"; await ruim.send(new PutObjectCommand({ Bucket: "bkp", Key: nomeDoSelo(fut), Body: Buffer.from("{}") })); const rf = await traz(e); ok("selo com data de 2099 não vira 'o mais novo' para sempre", integra(rf, c3, src) && rf.comDataFutura === 1, rf.erro); ok("e é acusado", (await c.d.vigiar(new Date(e.agora()))).futuras === 1);
  const fx = novaExecucao(new Date(e.agora() + 1000)); await ruim.send(new PutObjectCommand({ Bucket: "bkp", Key: nomeDoSelo(fx), Body: Buffer.from("{}") })); ok("selo forjado sem conteúdo é recusado; o conjunto bom continua restaurável pelo nome", /recusado/.test((await traz(e)).erro) && integra(await traz(e, { conjunto: c3.x }), c3, src));
  e.est.desvio += 400 * DIA; e.ciclo(); ok("um ano depois do sumiço, os arquivos continuam lá: nenhuma regra apaga nas pastas de arquivos", e.versoes("bkp", "storage/").filter((v) => !v.marcador).length >= 3); await e.fechar(); }

// ---- versão perdida de verdade (dono da conta, fora da trava) ----
{ const { e, src } = await novo(); await copia(e, src); e.est.buckets.bkp.v.delete("storage/fotos/a.png.age"); e.est.desvio += 60000; const c = await copia(e, src); ok("arquivo que sumiu do destino é copiado de novo sozinho", c.m.resumo.copiados === 1 && !c.v.problemas.length && integra(await traz(e), c, src), JSON.stringify(c.m.resumo));
  e.est.buckets.bkp.v.delete("storage/fotos/a.png.age"); await cli(e, "copia").send(new PutObjectCommand({ Bucket: "bkp", Key: "storage/fotos/a.png.age", Body: Buffer.from("x") })); e.est.desvio += 60000; const c2 = await copia(e, src); ok("mesmo que alguém tenha posto lixo no lugar", c2.m.resumo.copiados === 1 && !c2.v.problemas.length && integra(await traz(e), c2, src), JSON.stringify([c2.m.resumo, c2.v])); await e.fechar(); }

// ---- arquivo trocado na origem ----
{ const { e, src } = await novo(); await copia(e, src); src.m.set("fotos/a.png", Buffer.from("versão 2")); e.est.desvio += 60000; const c = await copia(e, src), r = await traz(e); ok("arquivo trocado vira versão própria; o original fica", c.m.resumo.versoes === 1 && !c.v.problemas.length && !r.erro && r.objetos === 5 + 4, JSON.stringify([c.m.resumo, r.erro, r.objetos])); await e.fechar(); }

// ---- trava: renovação ----
{ const { e, src } = await novo(); await copia(e, src); e.est.desvio += 5 * DIA; const a = await copia(e, src); e.est.desvio += 7 * DIA; src.m.delete("docs/vazio"); const b = await copia(e, src), ate = (k) => Math.round((e.versoes("bkp", k)[0].ate - e.agora()) / DIA);
  ok("a trava é renovada quando faltam menos de 20 dias, não a cada hora", a.m.resumo.travas_renovadas === 0 && b.m.resumo.travas_renovadas === 2 && ate("storage/fotos/a.png.age") === 30, JSON.stringify([a.m.resumo, b.m.resumo])); ok("arquivo que saiu da origem deixa de ser renovado (e pode ser eliminado depois do prazo)", ate("storage/docs/vazio.age") === 18);
  e.est.desvio += 11 * DIA; e.est.falhas = [{ op: "PutObjectRetention", status: 403, codigo: "AccessDenied" }]; const c = await copia(e, src); ok("se a renovação for recusada, avisa e a cópia segue íntegra", c.m.resumo.travas_nao_renovadas === 2 && !c.v.problemas.length); await e.fechar(); }

// ---- limpeza e regra do bucket, 45 dias de hora em hora (amostra de 4 em 4 h) ----
{ const { e } = await novo(), src = origem(new Map([["docs/x", Buffer.from("x")]])); let pior = Infinity, alertas = 0, esc = 0, erros = 0;
  for (let h = 0; h < 45 * 24; h += 4) { const c = await copia(e, src), vs = (await Promise.all(CONJUNTO.map(c.d.versoes))).flat(), jaFoi = new Set(vs.filter((v) => v.marcador && v.atual).map((v) => v.chave));
    for (const p of paraApagar([...new Set(vs.map((v) => v.chave))], c.agora)) if (!jaFoi.has(p)) await c.d.esconder(p).then(() => esc++, () => erros++); const a = await c.d.vigiar(c.agora); alertas += a.sobrepostas + a.escondidas + a.futuras; if (h % 24 === 20) { e.ciclo(); if (h > 31 * 24) pior = Math.min(pior, new Set(e.visiveis("bkp", "manifest/").map((x) => x.slice(9, 19))).size); } e.est.desvio += 4 * 3600000; }
  const selos = new Set(e.versoes("bkp", "manifest/").filter((v) => !v.marcador).map((v) => v.k)), partes = new Set(e.versoes("bkp").filter((v) => !v.marcador).map((v) => v.k)), vis = e.visiveis("bkp", "manifest/");
  ok("45 dias: sempre 30 dias ou mais com cópia, sem falso alerta e sem erro de limpeza", pior >= 30 && alertas === 0 && esc > 0 && erros === 0, JSON.stringify({ pior, alertas, esc, erros })); ok("todo selo à vista tem o conjunto inteiro", vis.length > 30 && vis.every((k) => ["db", "schema", "complementos"].every((p) => partes.has(nomeDaParte(p, k.slice(9, -5)))))); ok("o vencido foi de fato apagado pelo bucket (o armazenamento não cresce para sempre)", selos.size < 90, selos.size);
  const antes = selos.size; e.est.desvio += 60 * DIA; e.ciclo(); ok("backup parado por 60 dias: as cópias à vista continuam todas lá", e.visiveis("bkp", "manifest/").length === vis.length && antes >= vis.length); const r = await traz(e); ok("e a última ainda restaura", !r.erro, r.erro); await e.fechar(); }

// ---- quedas, limites e destino mal configurado ----
{ const { e, src } = await novo(); e.est.falhas = [{ op: "PutObject", chave: "db/", status: 503, vezes: 2 }]; const c = await copia(e, src); ok("503 passageiro: insiste e conclui", !c.v.problemas.length); e.est.desvio += 60000;
  e.est.falhas = [{ op: "PutObject", chave: "storage-manifest/", status: 500, vezes: 1, depois: true }]; const c2 = await copia(e, src); ok("gravou mas a resposta se perdeu: o reenvio duplica a versão, sem falso alerta e sem estragar a restauração", e.versoes("bkp", nomeDosArquivos(c2.x)).length === 2 && (await c2.d.vigiar(new Date(e.agora()))).sobrepostas === 0 && integra(await traz(e), c2, src));
  e.est.falhas = []; e.est.desvio += 60000; const c3 = await copia(e, src, { selar: false }), r = await traz(e); ok("queda antes do selo: fica o conjunto anterior, e a incompleta é avisada", integra(r, c2, src) && r.incompletasMaisNovas === 1 && !!c3.x);
  e.est.pagina = 2; ok("listagem em páginas pequenas traz tudo", (await listarVersoes(cli(e, "copia"), "bkp", "")).length === e.versoes("bkp").length && integra(await traz(e), c2, src)); delete e.est.pagina;
  e.est.limite = true; const l = await falha(() => abrirDestino(E(e, "leitura"), { papel: "leitura", rede: { base: 1 } })); ok("limite diário atingido: diz que é o limite, não 'sem permissão'", /limite diário/.test(l?.message), l?.message); e.est.limite = false;
  const g = (o) => falha(() => abrirDestino({ ...E(e), ...o }, { rede: { base: 1 } })).then((x) => x?.message ?? "ACEITOU"); ok("chave errada: recusada sem mostrar o segredo", /recusada/.test(await g({ BACKUP_DEST_SECRET_ACCESS_KEY: "SEGREDO-ERRADO" })) && !/SEGREDO-ERRADO/.test(await g({ BACKUP_DEST_SECRET_ACCESS_KEY: "SEGREDO-ERRADO" })));
  ok("chave da restauração não serve para copiar, nem a da cópia para restaurar", /falta permissão/.test(await g({ BACKUP_DEST_ACCESS_KEY_ID: "id-leitura", BACKUP_DEST_SECRET_ACCESS_KEY: "segredo-leitura" })) && /permissão a mais/.test((await falha(() => abrirDestino(E(e), { papel: "leitura" })))?.message));
  e.est.chaves["id-copia"].caps.push("deleteFiles"); ok("chave que consegue apagar é recusada antes de qualquer cópia", /permissão a mais: deleteFiles/.test(await g({}))); e.est.chaves["id-copia"].caps.pop();
  e.est.buckets.bkp.trava.isFileLockEnabled = false; ok("bucket sem trava é recusado", /sem a trava/.test(await g({}))); e.est.buckets.bkp.trava.isFileLockEnabled = true;
  const s3 = cli(e, "copia"), put = () => falha(() => gravarTravado(s3, { Bucket: "bkp", Key: `db/${randomBytes(4).toString("hex")}`, corpo: Buffer.from("x"), dias: 2, agora: new Date(e.agora()) })); e.est.ignorarTrava = true; ok("destino que aceita o arquivo mas não trava: reprovado", /trava não confirmada/.test((await put())?.message)); e.est.ignorarTrava = false; e.est.encurtarTrava = true; ok("destino que trava por menos tempo que o pedido: reprovado", /não é a pedida/.test((await put())?.message)); e.est.encurtarTrava = false; ok("e com a trava valendo, aceito", (await put()) === null);
  e.est.buckets.bkp.v.get(nomeDaParte("db", c2.x))[0].corpo = Buffer.from("corrompido"); ok("bytes corrompidos no destino: o hash do selo recusa", /não é o que foi selado/.test((await traz(e)).erro)); await e.fechar(); }

// ---- a linha de comando que o workflow de restauração roda ----
{ const { e, src } = await novo(), c = await copia(e, src), dir = join(base, "cli"), roda = (o) => new Promise((r) => { const p = spawn("node", ["scripts/backup/nuvem/baixar_copia.mjs"], { env: { PATH: process.env.PATH, ...E(e, "leitura"), BACKUP_ESPELHO_DIR: dir, BACKUP_SELO_SAIDA: join(base, "selo.json"), NUVEM_LOG_PUBLICO: "true", ...o } }); let t = ""; p.stdout.on("data", (d) => (t += d)); p.stderr.on("data", (d) => (t += d)); p.on("close", (s) => r({ s, t })); });
  const r = await roda({}), n = readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, f)).isFile()).length; ok("baixar: sai com 0, traz 8 arquivos, sem nomes nem chave no log", r.s === 0 && n === 8 && !/segredo|ação|fotos/.test(r.t), r.t); ok("identifica o selo para comparar com a evidência", JSON.parse(readFileSync(join(base, "selo.json"))).sha256 === sha256(e.corpo("bkp", nomeDoSelo(c.x))));
  const g = await roda(E(e, "copia")); ok("com chave que grava, recusa antes de baixar", g.s === 1 && /permissão a mais/.test(g.t)); await e.fechar(); }
rmSync(base, { recursive: true, force: true });
console.log(`\n${total - bad}/${total} verificações passaram (emulador; não vale como prova contra o B2 real)`); process.exit(bad ? 1 : 0);
