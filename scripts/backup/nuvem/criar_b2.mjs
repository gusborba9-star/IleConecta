// Prepara a conta Backblaze B2 do backup, sem erro manual: buckets, trava, regras e chaves exatamente como b2.mjs exige. Roda num terminal do PROPRIETÁRIO; nunca no GitHub.
//   criar_b2.mjs plano     mostra o que seria criado (não pede chave, não conecta)
//   criar_b2.mjs provar    bucket descartável com dados sintéticos: responde o que só o B2 real responde (docs/governanca/BACKUP_B2.md)
//   criar_b2.mjs criar     buckets definitivos e as três chaves; mostra cada valor uma vez, com o nome do segredo e o ambiente do GitHub
//   criar_b2.mjs chaves    só chaves novas (troca anual); não apaga as antigas
//   criar e chaves aceitam `--gravar`: cada valor vai direto para o segredo do GitHub, sem aparecer na tela (recomendado no celular)
// A chave mestra é digitada na hora, sem aparecer na tela; não vai para arquivo, argumento nem variável de ambiente. Nada existente é alterado nem apagado.
import { randomBytes } from "node:crypto";
import { ARQUIVOS, CHAVES, CONJUNTO, COPIA, EVIDENCIAS, TRAVA_MODO, classificar, conferirBalde, conferirChave, entrar, explicar, originais, regiaoDe } from "../b2.mjs";
import { ambientes, exigirAcesso, gravar, recusar, terminal } from "./segredos.mjs";
export const VALIDADE_DIAS = 365;
const regra = (fileNamePrefix, dias = 7) => ({ fileNamePrefix, daysFromHidingToDeleting: dias, daysFromUploadingToHiding: null });
export const BUCKETS = { copia: { bucketName: COPIA, fileLockEnabled: true, lifecycleRules: [...CONJUNTO, ...ARQUIVOS].map((x) => regra(x)) }, evidencia: { bucketName: EVIDENCIAS, fileLockEnabled: false, lifecycleRules: [regra("estado/")] } };
/** Cada chave: papel, bucket e onde o proprietário a cadastra. */
export const DESTINOS = [
  { papel: "copia", balde: "copia", nome: "ileconecta-copia", segredos: [["backup", "BACKUP_DEST"]] },
  { papel: "leitura", balde: "copia", nome: "ileconecta-restauracao", segredos: [["restauracao", "BACKUP_DEST"]] },
  { papel: "evidencia", balde: "evidencia", nome: "ileconecta-evidencias", segredos: [["backup", "EVIDENCIA"], ["restauracao", "EVIDENCIA"]] },
];
const comContexto = (o) => (e) => { throw new Error(`${o}: ${/duplicate_bucket_name/.test(e?.code) ? "o nome já existe em outra conta do B2 (os nomes são únicos no mundo). Avisar: o nome precisa mudar também no código" : /email_not_verified/.test(e?.code) ? "confirmar o e-mail da conta B2 primeiro" : /no_payment_history/.test(e?.code) ? "a conta exige histórico de pagamento para isto. PARE: não cadastrar cartão sem decidir" : explicar(e)}`); };
export function exigirMestra(s) { const falta = ["writeBuckets", "writeKeys", "listBuckets", "writeBucketRetentions"].filter((c) => !s.capacidades.includes(c)); if (falta.length || s.buckets.length) throw new Error("esta não é a chave mestra da conta (ou não pode criar buckets e chaves)"); regiaoDe(s.s3); return s; }

/** Buckets: cria o que falta, reaproveita o que está certo e PARA diante do que está diferente. */
export async function garantirBuckets(mestra, dizer = () => {}) {
  const ids = {}; for (const [papel, c] of Object.entries(BUCKETS)) {
    let b = await mestra.balde(c.bucketName).catch(comContexto(`leitura do bucket ${c.bucketName}`)); const existia = !!b;
    if (!b) { await mestra.criarBalde(c).catch(comContexto(`criação do bucket ${c.bucketName}`)); b = await mestra.balde(c.bucketName); }
    const p = conferirBalde(papel, b); if (p.length) throw new Error(`bucket ${c.bucketName} ${existia ? "já existia e está diferente" : "saiu diferente"} do exigido: ${p.join("; ")}. Nada foi alterado nele`);
    ids[papel] = b.bucketId; dizer(`${existia ? "já existia, conferido" : "criado e conferido"}: ${c.bucketName}`);
  } return ids;
}
/** Chaves novas, cada uma conferida pelo próprio B2 antes de ser entregue. */
export async function criarChaves(mestra, ids, abrir) {
  const out = []; for (const d of DESTINOS) {
    const c = await mestra.criarChave({ keyName: d.nome, capabilities: CHAVES[d.papel], bucketIds: [ids[d.balde]], validDurationInSeconds: VALIDADE_DIAS * 86400 }).catch(comContexto(`criação da chave ${d.nome}`));
    const s = await abrir(c.applicationKeyId, c.applicationKey), p = conferirChave(d.papel, s, BUCKETS[d.balde].bucketName); if (s.s3 !== mestra.s3) p.push("região diferente"); if (p.length) throw new Error(`a chave ${d.nome} saiu diferente do pedido: ${p.join("; ")}. Apagar no painel do B2`);
    out.push({ ...d, id: c.applicationKeyId, segredo: c.applicationKey });
  } return out;
}
/** Prova contra o B2 real: só dados sintéticos, num bucket próprio, trava de 1 dia. */
export async function provar(mestra, abrir) {
  const { criarCliente, gravarTravado, listarVersoes } = await import("../storage_bytes.mjs"), S = await import("@aws-sdk/client-s3"), r = [], anota = (n, ok, d = "") => r.push({ n, ok: ok === null ? null : !!ok, d }), barrou = (x) => ["permissao", "credencial", "outro"].includes(x), nega = (p) => p.then(() => "aceitou", (e) => classificar(e));
  const Bucket = `ileconecta-prova-${randomBytes(5).toString("hex")}`, agora = new Date(); await mestra.criarBalde({ bucketName: Bucket, fileLockEnabled: true, lifecycleRules: [regra("", 1)] }).catch(comContexto("bucket de prova")); anota("a conta aceita bucket com trava", (await mestra.balde(Bucket)).fileLockConfiguration?.value?.isFileLockEnabled);
  const id = (await mestra.balde(Bucket)).bucketId, chave = async (papel) => { const c = await mestra.criarChave({ keyName: `prova-${papel.replace("_", "-")}`, capabilities: CHAVES[papel], bucketIds: [id], validDurationInSeconds: 86400 }); return { ...c, s: await abrir(c.applicationKeyId, c.applicationKey), s3: criarCliente({ endpoint: mestra.s3, accessKeyId: c.applicationKeyId, secretAccessKey: c.applicationKey, region: regiaoDe(mestra.s3) }) }; };
  const g = await chave("copia"), l = await chave("leitura"), Key = "db/prova ção.txt", corpo = Buffer.from("dado sintético"); anota("as permissões da chave são exatamente as pedidas", !conferirChave("copia", g.s, Bucket).length && !conferirChave("leitura", l.s, Bucket).length);
  let v; try { v = await gravarTravado(g.s3, { Bucket, Key, corpo, dias: 1, agora }); anota("grava com trava, md5 e releitura da trava por versão", true); } catch (e) { anota("grava com trava, md5 e releitura da trava por versão", false, explicar(e)); return { Bucket, r }; }
  const alvo = { Bucket, Key, VersionId: v.versao }, encurtar = () => g.s3.send(new S.PutObjectRetentionCommand({ ...alvo, Retention: { Mode: TRAVA_MODO, RetainUntilDate: new Date(agora.getTime() + 3600000) } }));
  const x1 = await nega(g.s3.send(new S.DeleteObjectCommand(alvo))); anota("a chave da cópia não apaga versão", barrou(x1), x1); const x2 = await nega(mestra.apagarVersao(Key, v.versao)); anota("nem a chave MESTRA apaga versão travada", barrou(x2), x2); const x3 = await nega(encurtar()); anota("a trava não pode ser encurtada", barrou(x3), x3);
  const x4 = await nega(g.s3.send(new S.PutObjectRetentionCommand({ ...alvo, Retention: { Mode: TRAVA_MODO, RetainUntilDate: new Date(agora.getTime() + 90000000) } }))); anota("a trava pode ser renovada", x4 === "aceitou", x4);
  await new Promise((z) => setTimeout(z, 1100)); await g.s3.send(new S.PutObjectCommand({ Bucket, Key, Body: Buffer.from("gravado por cima") })); const vs = await listarVersoes(g.s3, Bucket, "db/"); anota("a versão original é reconhecida depois de gravarem por cima", vs.length === 2 && originais(vs).get(Key)?.versao === v.versao, `${vs.length} versões`);
  const x5 = await nega(g.s.esconder(Key)); anota("arquivo travado pode ser escondido (é assim que a limpeza funciona)", x5 === "aceitou", x5); const lido = await l.s3.send(new S.GetObjectCommand(alvo)).then(async (y) => { const ps = []; for await (const c of y.Body) ps.push(c); return Buffer.concat(ps).equals(corpo); }, () => false); anota("escondido, continua legível pela versão, com a chave só de leitura", lido);
  const x6 = await nega(l.s3.send(new S.PutObjectCommand({ Bucket, Key: "db/x", Body: "x" }))); anota("a chave de leitura não grava, e o erro é de permissão", x6 === "permissao" || x6 === "credencial", x6); const x7 = await nega(criarCliente({ endpoint: mestra.s3, accessKeyId: g.applicationKeyId, secretAccessKey: `${g.applicationKey.slice(0, -1)}${g.applicationKey.endsWith("x") ? "y" : "x"}`, region: regiaoDe(mestra.s3) }).send(new S.ListObjectsV2Command({ Bucket }))); anota("chave errada é reconhecida como chave errada", x7 === "credencial", x7);
  anota("limite diário e regras do bucket (levam dias): não provados aqui", null); return { Bucket, r };
}
export function cartoes(chaves, endpoint) { return chaves.flatMap((c) => c.segredos.flatMap(([amb, pre]) => [...(pre === "BACKUP_DEST" ? [{ amb, nome: "BACKUP_DEST_ENDPOINT", valor: endpoint }] : []), { amb, nome: `${pre}_ACCESS_KEY_ID`, valor: c.id }, { amb, nome: `${pre}_SECRET_ACCESS_KEY`, valor: c.segredo }])); }

async function cli(modo, direto) {
  if (modo === "plano" || !["provar", "criar", "chaves"].includes(modo)) {
    for (const [p, b] of Object.entries(BUCKETS)) console.log(`bucket ${b.bucketName}: privado, ${b.fileLockEnabled ? "com trava" : "sem trava"}; apaga 7 dias depois de escondido em ${b.lifecycleRules.map((x) => x.fileNamePrefix).join(" ")} (${p})`); for (const d of DESTINOS) console.log(`chave ${d.nome}: ${CHAVES[d.papel].join(", ")}; ${VALIDADE_DIAS} dias`); console.log("modos: plano | provar | criar | chaves"); return modo === "plano" ? 0 : 2;
  }
  const nao = recusar(); if (nao) { console.log(nao); return 1; }
  if (direto && modo !== "provar") ambientes(exigirAcesso(), undefined, console.log); // antes de criar qualquer chave: se o GitHub não aceitar, nada nasce sem destino
  const t = terminal(); try {
    const id = await t.perguntar("keyID da chave mestra: "), segredo = await t.perguntar("applicationKey da chave mestra (não aparece): ", true), abrir = (i, s) => entrar({ id: i, segredo: s }), mestra = exigirMestra(await abrir(id, segredo).catch(comContexto("entrada no B2")));
    if (modo === "provar") { const { Bucket, r } = await provar(mestra, abrir); for (const x of r) console.log(`${x.ok === null ? "----" : x.ok ? "PASS" : "FAIL"} ${x.n}${x.d ? ` (${x.d})` : ""}`); console.log(`\nbucket de prova: ${Bucket} (só dado sintético; pode ser apagado no painel depois de 25 horas). Este resultado não contém segredo: pode colar na conversa.`); return r.some((x) => x.ok === false) ? 1 : 0; }
    let ids; if (modo === "criar") ids = await garantirBuckets(mestra, (x) => console.log(x)); else { ids = {}; for (const [p, c] of Object.entries(BUCKETS)) { const b = await mestra.balde(c.bucketName), e = conferirBalde(p, b); if (e.length) throw new Error(`bucket ${c.bucketName}: ${e.join("; ")}`); ids[p] = b.bucketId; } }
    const l = cartoes(await criarChaves(mestra, ids, abrir), mestra.s3); if (direto) { for (const c of l) { gravar(c); console.log(`gravado em ${c.amb}: ${c.nome}`); } console.log("Pronto. Nenhum valor foi mostrado. Falta: segredos.mjs colar"); return 0; }
    console.log(`\n${l.length} valores para cadastrar em GitHub, Settings, Environments. Nunca na conversa.`);
    for (const [i, c] of l.entries()) { console.log(`\n[${i + 1} de ${l.length}] ambiente ${c.amb}\n  ${c.nome}\n  ${c.valor}`); await t.perguntar("Enter depois de cadastrar: "); process.stdout.write("\u001b[2J\u001b[3J\u001b[H"); }
    console.log("Pronto. Conferir com o workflow Conferir segredos do P2."); return 0;
  } finally { t.fechar(); }
}
if (process.argv[1]?.endsWith("criar_b2.mjs")) process.exit(await cli(process.argv[2], process.argv.includes("--gravar")).catch((e) => { console.log(`PAROU: ${e.message}`); return 1; }));
