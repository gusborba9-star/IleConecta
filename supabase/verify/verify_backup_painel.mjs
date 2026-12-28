// Chave criada no PAINEL do B2 (sem terminal), com tudo o que ela traz: aceita só no próprio bucket, e o que ela NÃO consegue destruir. Contra o emulador; a trava foi provada no B2 real (docs/governanca/BACKUP_B2.md).
import { DeleteObjectCommand, GetObjectCommand, PutObjectRetentionCommand } from "../../scripts/backup/node_modules/@aws-sdk/client-s3/dist-cjs/index.js";
import { emulador, configPadrao } from "../../scripts/backup/emulador_b2.mjs";
import { COPIA, EVIDENCIAS, conferirBalde, conferirChave, entrar } from "../../scripts/backup/b2.mjs";
import { abrirDestino } from "../../scripts/backup/destino.mjs";
import { criarCliente } from "../../scripts/backup/storage_bytes.mjs";
import { REGRAS, preparar } from "../../scripts/backup/nuvem/preparar_balde.mjs";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; console.log(`${c ? "PASS" : "FAIL"} ${t}${d && !c ? ` — ${d}` : ""}`); if (!c) bad++; }, falha = (f) => Promise.resolve().then(f).then(() => "", (e) => e.message || e.name);
// lista real devolvida pelo B2 para "Read and Write" preso a um bucket (execução 52216844526)
const RW = "bypassGovernance, deleteFiles, listAllBucketNames, listBuckets, listFiles, readBucketEncryption, readBucketLifecycleRules, readBucketLogging, readBucketNotifications, readBucketReplications, readBucketRetentions, readBuckets, readFileLegalHolds, readFileRetentions, readFiles, shareFiles, writeBucketEncryption, writeBucketLifecycleRules, writeBucketLogging, writeBucketNotifications, writeBucketReplications, writeBucketRetentions, writeBuckets, writeFileLegalHolds, writeFileRetentions, writeFiles".split(", ");
const RO = RW.filter((c) => /^(read|list)/.test(c)).concat("shareFiles"), DIA = 86400000;
const monta = async () => { const c = configPadrao({ copia: COPIA, evidencias: EVIDENCIAS }); c.chaves["id-copia"].caps = [...RW]; c.chaves["id-leitura"].caps = [...RO]; c.buckets[COPIA].lifecycleRules = []; return emulador(0, c); };
const abre = (e, k = "copia") => entrar({ endpoint: e.url, id: `id-${k}`, segredo: `segredo-${k}` }), env = (e, k = "copia", x = {}) => ({ BACKUP_RCLONE_REMOTE: `DEST:${COPIA}`, BACKUP_DEST_ENDPOINT: e.url, BACKUP_DEST_ACCESS_KEY_ID: `id-${k}`, BACKUP_DEST_SECRET_ACCESS_KEY: `segredo-${k}`, BACKUP_CHAVE_DO_PAINEL: "true", ...x });
const quieto = () => {};
{ const e = await monta(), s = await abre(e), l = await abre(e, "leitura"), P = { painel: true }, j = (papel, x, muda = {}, o = P) => conferirChave(papel, { ...x, ...muda }, COPIA, Date.now(), o).join("; ");
  ok("chave do painel aceita para a cópia", j("copia", s) === "", j("copia", s)); ok("'Read Only' aceita para a restauração", j("leitura", l) === "", j("leitura", l));
  ok("sem a opção do painel, continua recusada", /permissão a mais/.test(j("copia", s, {}, {})) );
  ok("'Read and Write' no lugar da restauração: recusada", /permissão a mais: .*deleteFiles/.test(j("leitura", s))); ok("'Read Only' no lugar da cópia: recusada", /falta permissão/.test(j("copia", l)));
  for (const c of ["listKeys", "writeKeys", "deleteKeys", "deleteBuckets", "permissaoNovaQueNinguemConhece"]) ok(`com ${c}: recusada`, j("copia", s, { capacidades: [...RW, c] }).includes(c));
  ok("chave de todos os buckets: recusada", /todos os buckets/.test(j("copia", s, { buckets: [] }))); ok("chave de dois buckets: recusada", /só ao bucket certo/.test(j("copia", s, { buckets: [...s.buckets, { id: "x", name: "outro" }] })));
  await e.fechar(); }
{ const e = await monta(), B = e.est.buckets[COPIA], roda = async () => falha(async () => preparar(await abre(e), quieto));
  ok("antes das regras, a cópia recusa o bucket", /falta a regra/.test(await falha(() => abrirDestino(env(e)))));
  ok("regras aplicadas", (await roda()) === "" && B.lifecycleRules.length === 7); ok("bucket passa na conferência completa", conferirBalde("copia", await (await abre(e)).balde(COPIA)).length === 0); const r = B.revision; ok("repetir não altera nada", (await roda()) === "" && B.revision === r);
  B.lifecycleRules = [{ fileNamePrefix: "", daysFromHidingToDeleting: 1, daysFromUploadingToHiding: 1 }]; ok("regra de outra origem: para sem alterar", /não são as nossas/.test(await roda()) && B.lifecycleRules.length === 1);
  B.lifecycleRules = [...REGRAS, REGRAS[0]].slice(1); ok("as nossas em outra ordem: reconhecidas", (await roda()) === ""); B.lifecycleRules = [];
  B.bucketType = "allPublic"; ok("bucket público: para", /não é privado/.test(await roda())); B.bucketType = "allPrivate"; B.trava = { isFileLockEnabled: false }; ok("sem Object Lock: para", /Object Lock/.test(await roda()));
  B.trava = { isFileLockEnabled: true, defaultRetention: { mode: "compliance", period: { duration: 5, unit: "days" } } }; ok("retenção padrão ligada: para", /retenção padrão/.test(await roda())); B.trava = { isFileLockEnabled: true, defaultRetention: { mode: null, period: null } };
  ok("nenhuma parada alterou o bucket", B.lifecycleRules.length === 0); e.est.ignorarRegras = true; ok("o B2 não aplicou: não diz que aplicou", /não ficaram como pedido/.test(await roda())); await e.fechar(); }
{ // conta invadida: quem tem a chave do painel tenta destruir as cópias
  const e = await monta(); await preparar(await abre(e), quieto); const d = await abrirDestino(env(e)), agora = new Date(e.agora()), diaria = await d.enviar("db/2026-12-28/a.enc", Buffer.from("diaria"), { agora, primeiroDoDia: true }), hora = await d.enviar("db/2026-12-28/b.enc", Buffer.from("hora"), { agora }), foto = await d.enviar("storage/x", Buffer.from("foto"), { agora });
  const s3 = criarCliente({ endpoint: e.url, accessKeyId: "id-copia", secretAccessKey: "segredo-copia" }), s = await abre(e), alvos = [["db/2026-12-28/a.enc", diaria.versao, "cópia do dia"], ["storage/x", foto.versao, "arquivo"], ["db/2026-12-28/b.enc", hora.versao, "cópia da hora"]];
  const le = async (k, v) => falha(() => s3.send(new GetObjectCommand({ Bucket: COPIA, Key: k, VersionId: v })));
  for (const [k, v, t] of alvos) {
    ok(`${t}: apagar pela versão recusado`, (await falha(() => s3.send(new DeleteObjectCommand({ Bucket: COPIA, Key: k, VersionId: v })))) !== ""); ok(`${t}: apagar com bypass recusado`, (await falha(() => s3.send(new DeleteObjectCommand({ Bucket: COPIA, Key: k, VersionId: v, BypassGovernanceRetention: true })))) !== "");
    ok(`${t}: apagar pela API nativa recusado`, (await falha(() => s.apagarVersao(k, v))) !== ""); ok(`${t}: encurtar a trava recusado`, (await falha(() => s3.send(new PutObjectRetentionCommand({ Bucket: COPIA, Key: k, VersionId: v, BypassGovernanceRetention: true, Retention: { Mode: "GOVERNANCE", RetainUntilDate: new Date(e.agora() + 1000) } })))) !== ""); await s.esconder(k); }
  await s.regras(await s.balde(COPIA), [{ fileNamePrefix: "", daysFromHidingToDeleting: 1, daysFromUploadingToHiding: 1 }]);
  ok("regras trocadas pelo invasor: a próxima cópia reprova e avisa", /bucket do backup recusado/.test(await falha(() => abrirDestino(env(e)))));
  e.est.desvio += 1.5 * DIA; e.ciclo(); for (const [k, v, t] of alvos) ok(`${t}: 36 h depois do ataque, ainda se lê pela versão`, (await le(k, v)) === "");
  e.est.desvio += 18 * DIA; e.ciclo(); ok("19 dias depois: cópia do dia e arquivo continuam", (await le(...alvos[0])) === "" && (await le(...alvos[1])) === "");
  ok("LIMITE CONHECIDO: a cópia da hora, vencida a trava de 2 dias, é destruída", (await le(...alvos[2])) !== ""); await e.fechar(); }
console.log(`${n - bad}/${n}`); process.exit(bad ? 1 : 0);
