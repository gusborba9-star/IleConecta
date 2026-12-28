// Prepara a conta Backblaze B2 do backup, sem erro manual: buckets, trava, regras e chaves exatamente como b2.mjs exige. Roda num terminal do PROPRIETÁRIO; nunca no GitHub.
//   criar_b2.mjs plano     mostra o que seria criado (não pede chave, não conecta)
// A prova com bucket descartável é outro programa, que não sabe criar nada definitivo: prova_b2.mjs
//   criar_b2.mjs criar     buckets definitivos e as três chaves; mostra cada valor uma vez, com o nome do segredo e o ambiente do GitHub
//   criar_b2.mjs chaves    só chaves novas (troca anual); não apaga as antigas
//   criar e chaves aceitam `--gravar`: cada valor vai direto para o segredo do GitHub, sem aparecer na tela (recomendado no celular)
// A chave mestra é digitada na hora, sem aparecer na tela; não vai para arquivo, argumento nem variável de ambiente. Nada existente é alterado nem apagado.
import { ARQUIVOS, CHAVES, CONJUNTO, COPIA, EVIDENCIAS, conferirBalde, conferirChave, entrar, explicar, regiaoDe } from "../b2.mjs";
import { ambientes, exigirAcesso, gravar, recusar, terminal } from "./segredos.mjs";
export const VALIDADE_DIAS = 365;
const regra = (fileNamePrefix, dias = 7) => ({ fileNamePrefix, daysFromHidingToDeleting: dias, daysFromUploadingToHiding: null });
export const BUCKETS = { copia: { bucketName: COPIA, fileLockEnabled: true, lifecycleRules: [...CONJUNTO, ...ARQUIVOS].map((x) => regra(x)) }, evidencia: { bucketName: EVIDENCIAS, fileLockEnabled: false, lifecycleRules: [regra("estado/")] } };
/** Cada chave: papel, bucket e onde o proprietário a cadastra. */
export const DESTINOS = [
  { papel: "copia", balde: "copia", nome: "ileconecta-copia", segredos: [["backup", "BACKUP_DEST"]] },
  { papel: "leitura", balde: "copia", nome: "ileconecta-restauracao", segredos: [["restauracao", "BACKUP_DEST"]] },
  { papel: "evidencia", balde: "evidencia", nome: "ileconectaevidencias2026", segredos: [["backup", "EVIDENCIA"], ["restauracao", "EVIDENCIA"]] },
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
export function cartoes(chaves, endpoint) { return chaves.flatMap((c) => c.segredos.flatMap(([amb, pre]) => [...(pre === "BACKUP_DEST" ? [{ amb, nome: "BACKUP_DEST_ENDPOINT", valor: endpoint }] : []), { amb, nome: `${pre}_ACCESS_KEY_ID`, valor: c.id }, { amb, nome: `${pre}_SECRET_ACCESS_KEY`, valor: c.segredo }])); }

async function cli(modo, direto) {
  if (modo === "plano" || !["criar", "chaves"].includes(modo)) {
    for (const [p, b] of Object.entries(BUCKETS)) console.log(`bucket ${b.bucketName}: privado, ${b.fileLockEnabled ? "com trava" : "sem trava"}; apaga 7 dias depois de escondido em ${b.lifecycleRules.map((x) => x.fileNamePrefix).join(" ")} (${p})`); for (const d of DESTINOS) console.log(`chave ${d.nome}: ${CHAVES[d.papel].join(", ")}; ${VALIDADE_DIAS} dias`); console.log("modos: plano | criar | chaves"); return modo === "plano" ? 0 : 2;
  }
  const nao = recusar(); if (nao) { console.log(nao); return 1; }
  if (direto) ambientes(exigirAcesso(), undefined, console.log); // antes de criar qualquer chave: se o GitHub não aceitar, nada nasce sem destino
  const t = terminal(); try {
    const id = await t.perguntar("keyID da chave mestra: "), segredo = await t.perguntar("applicationKey da chave mestra (não aparece): ", true), abrir = (i, s) => entrar({ id: i, segredo: s }), mestra = exigirMestra(await abrir(id, segredo).catch(comContexto("entrada no B2")));
    let ids; if (modo === "criar") ids = await garantirBuckets(mestra, (x) => console.log(x)); else { ids = {}; for (const [p, c] of Object.entries(BUCKETS)) { const b = await mestra.balde(c.bucketName), e = conferirBalde(p, b); if (e.length) throw new Error(`bucket ${c.bucketName}: ${e.join("; ")}`); ids[p] = b.bucketId; } }
    const l = cartoes(await criarChaves(mestra, ids, abrir), mestra.s3); if (direto) { for (const c of l) { gravar(c); console.log(`gravado em ${c.amb}: ${c.nome}`); } console.log("Pronto. Nenhum valor foi mostrado. Falta: segredos.mjs colar"); return 0; }
    console.log(`\n${l.length} valores para cadastrar em GitHub, Settings, Environments. Nunca na conversa.`);
    for (const [i, c] of l.entries()) { console.log(`\n[${i + 1} de ${l.length}] ambiente ${c.amb}\n  ${c.nome}\n  ${c.valor}`); await t.perguntar("Enter depois de cadastrar: "); process.stdout.write("\u001b[2J\u001b[3J\u001b[H"); }
    console.log("Pronto. Conferir com o workflow Conferir segredos do P2."); return 0;
  } finally { t.fechar(); }
}
if (process.argv[1]?.endsWith("criar_b2.mjs")) process.exit(await cli(process.argv[2], process.argv.includes("--gravar")).catch((e) => { console.log(`PAROU: ${e.message}`); return 1; }));
