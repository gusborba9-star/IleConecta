// Prova controlada do Backblaze B2: conta real, UM bucket descartável, poucos bytes de texto fictício, trava de no máximo 24 horas. Não cria nada definitivo, não lê nem grava segredo no GitHub, não toca em Supabase, Vercel ou Stripe.
//   prova_b2.mjs mostrar    a configuração exata e o que não tem volta (não pede chave, não conecta)
//   prova_b2.mjs iniciar    mostra, pede o nome do bucket digitado como confirmação e só então cria, trava e tenta quebrar a trava
//   prova_b2.mjs depois     24 horas mais tarde: lê o arquivo com a trava vencida e mostra que agora, e só agora, ele pode ser apagado
//   prova_b2.mjs encerrar   apaga o bucket de teste inteiro (pede confirmação; recusa se ainda houver trava)
// Roda num terminal do PROPRIETÁRIO; a chave mestra é digitada escondida e não vai para arquivo, argumento, variável nem tela. As chaves de teste são revogadas ao fim de cada etapa.
export const BUCKET = "prova-descartavel-7d5ee9fadc";
import { createHash } from "node:crypto";
import * as S from "@aws-sdk/client-s3";
import { CHAVES, COPIA, EVIDENCIAS, TRAVA_MODO, classificar, conferirChave, entrar, explicar, originais, regiaoDe } from "../b2.mjs";
import { criarCliente, gravarTravado, listarVersoes } from "../storage_bytes.mjs";
import { exigirMestra } from "./criar_b2.mjs";
import { recusar, terminal } from "./segredos.mjs";
const HORA = 3600000, A = "trava/a.txt", B = "trava/renova.txt", C = "livre/c.txt", D = "escondido/d.txt", texto = (k) => Buffer.from(`texto ficticio da prova: ${k}`);
export const CONFIG = { bucketName: BUCKET, bucketType: "allPrivate", fileLockEnabled: true, lifecycleRules: [{ fileNamePrefix: "escondido/", daysFromHidingToDeleting: 1, daysFromUploadingToHiding: null }] };
export const APRESENTACAO = `Bucket: ${BUCKET} (descartável; NUNCA será usado em produção: lá os nomes são ${COPIA} e ${EVIDENCIAS})
Visibilidade: privado
Object Lock: ligado na criação, sem retenção padrão no bucket
Trava: modo ${TRAVA_MODO}, por arquivo, no máximo 24 horas
Limpeza automática: só na pasta escondido/, 1 dia depois de escondido
Conteúdo: 4 arquivos de texto fictício, menos de 1 KB no total
SEM VOLTA: neste bucket o Object Lock não pode mais ser desligado; e, por até 24 horas, ninguém apaga os arquivos travados (nem você, nem a Backblaze). Depois disso o bucket inteiro pode ser apagado.`;
const motivo = (e) => `${classificar(e)}: ${String(e?.status ?? e?.$metadata?.httpStatusCode ?? "?")} ${String(e?.code ?? e?.name ?? "").slice(0, 40)}`;
export const tenta = (p) => Promise.resolve().then(p).then(() => ({ aceitou: true, d: "aceito" }), (e) => ({ aceitou: false, falhaDeRede: ["limite", "ocupado", "indisponivel", "ausente"].includes(classificar(e)), d: `recusado, ${motivo(e)}` }));
export const quando = (x) => new Date(x).toISOString().replace(".000", "");
export const linhas = () => { const r = []; return { r, anota: (n, ok, d = "") => r.push({ n, ok: ok === null ? null : !!ok, d }) }; };
/** Chave de teste, curta e só deste bucket. Guarda tudo o que é segredo em `sigilo`, para conferir a saída. */
async function chave(mestra, abrir, id, papel, segundos, sigilo) { const c = await mestra.criarChave({ keyName: `prova-${papel}`, capabilities: CHAVES[papel], bucketIds: [id], validDurationInSeconds: segundos }); sigilo.add(c.applicationKey).add(c.applicationKeyId); return { id: c.applicationKeyId, segredo: c.applicationKey, s: await abrir(c.applicationKeyId, c.applicationKey), s3: criarCliente({ endpoint: mestra.s3, accessKeyId: c.applicationKeyId, secretAccessKey: c.applicationKey, region: regiaoDe(mestra.s3) }) }; }
export const ler = async (s3, alvo) => { const y = await s3.send(new S.GetObjectCommand(alvo)), ps = []; for await (const c of y.Body) ps.push(c); return Buffer.concat(ps); };
export const trava = async (s3, alvo) => (await s3.send(new S.GetObjectRetentionCommand(alvo))).Retention;
const revogar = async (mestra, ks, anota) => { const x = await Promise.all(ks.map((k) => tenta(() => mestra.apagarChave(k.id)))); anota("chaves de teste revogadas no fim da etapa", x.every((y) => y.aceitou), `${x.filter((y) => y.aceitou).length} de ${ks.length}`); };

export async function iniciar(mestra, abrir, sigilo = new Set(), agora = new Date()) {
  const { r, anota } = linhas(), Bucket = BUCKET, ks = [];
  if (await mestra.balde(Bucket)) throw new Error("o bucket de prova já existe: a prova já começou. Usar `depois` ou `encerrar`");
  await mestra.criarBalde(CONFIG).catch((e) => { throw new Error(/no_payment_history/.test(e?.code) ? "a conta exige pagamento para isto. PARE: não cadastrar cartão" : /email_not_verified/.test(e?.code) ? "confirmar o e-mail da conta B2 primeiro" : /duplicate_bucket_name/.test(e?.code) ? "o nome já está em uso no mundo: avisar, para trocar" : explicar(e)); });
  try {
    const b = await mestra.balde(Bucket), t = b.fileLockConfiguration?.value, l = b.lifecycleRules ?? [];
    anota("bucket criado como apresentado: privado, trava ligada, sem retenção padrão, uma regra de limpeza", b.bucketType === "allPrivate" && t?.isFileLockEnabled === true && !t.defaultRetention?.period && l.length === 1 && l[0].fileNamePrefix === "escondido/" && l[0].daysFromHidingToDeleting === 1 && l[0].daysFromUploadingToHiding == null, `${b.bucketType}; trava ${t?.isFileLockEnabled}; padrão ${t?.defaultRetention?.mode ?? "nenhum"}`);
    const g = await chave(mestra, abrir, b.bucketId, "copia", 86400, sigilo); ks.push(g); const le = await chave(mestra, abrir, b.bucketId, "leitura", 86400, sigilo); ks.push(le);
    anota("as permissões das chaves são exatamente as pedidas, só neste bucket", !conferirChave("copia", g.s, Bucket).length && !conferirChave("leitura", le.s, Bucket).length);
    const poe = (Key) => gravarTravado(g.s3, { Bucket, Key, corpo: texto(Key), dias: 1, agora });
    let v; try { v = await poe(A); } catch (e) { anota("grava com trava e confere", false, explicar(e)); return { r }; }
    const alvo = { Bucket, Key: A, VersionId: v.versao }, ret = await trava(g.s3, alvo), horas = (new Date(ret.RetainUntilDate) - agora) / HORA; anota("retenção aplicada, lida de volta do B2", ret.Mode === TRAVA_MODO && horas > 23.9 && horas < 24.1, `${ret.Mode} até ${quando(ret.RetainUntilDate)}`);
    const integro = async () => { try { return (await ler(le.s3, alvo)).equals(texto(A)); } catch { return false; } }; anota("leitura com a chave só de leitura: conteúdo idêntico", await integro(), `sha256 ${createHash("sha256").update(texto(A)).digest("hex").slice(0, 16)}`);
    // o controle: a mesma chave mestra apaga um arquivo SEM trava. Sem isto, uma recusa poderia ser só falta de permissão
    const c = await g.s3.send(new S.PutObjectCommand({ Bucket, Key: C, Body: texto(C) })), xc = await tenta(() => mestra.apagarVersao(C, c.VersionId)); anota("controle: a chave mestra apaga um arquivo sem trava", xc.aceitou, xc.d);
    const barrado = async (n, p) => { const x = await tenta(p); anota(n, !x.aceitou && !x.falhaDeRede && (await integro()), x.d); };
    await barrado("a mesma chave mestra NÃO apaga o arquivo travado", () => mestra.apagarVersao(A, v.versao)); await barrado("a chave da cópia não apaga versão", () => g.s3.send(new S.DeleteObjectCommand(alvo)));
    const muda = (alvo2, Mode, ate) => () => g.s3.send(new S.PutObjectRetentionCommand({ ...alvo2, Retention: { Mode, RetainUntilDate: ate } }));
    await barrado("a trava não pode ser encurtada", muda(alvo, TRAVA_MODO, new Date(agora.getTime() + HORA))); await barrado("a trava não pode ser enfraquecida para GOVERNANCE", muda(alvo, "GOVERNANCE", new Date(agora.getTime() + 24 * HORA)));
    // renovar, sem nunca passar de 24 horas: nasce com 23 e vai a 24
    const md5 = createHash("md5").update(texto(B)).digest("base64"), pb = await g.s3.send(new S.PutObjectCommand({ Bucket, Key: B, Body: texto(B), ContentMD5: md5, ObjectLockMode: TRAVA_MODO, ObjectLockRetainUntilDate: new Date(agora.getTime() + 23 * HORA) })), ab = { Bucket, Key: B, VersionId: pb.VersionId }, xb = await tenta(muda(ab, TRAVA_MODO, new Date(agora.getTime() + 24 * HORA))); anota("a trava pode ser renovada (de 23 para 24 horas)", xb.aceitou && (new Date((await trava(g.s3, ab)).RetainUntilDate) - agora) / HORA > 23.9, xb.d);
    await new Promise((z) => setTimeout(z, 1100)); await g.s3.send(new S.PutObjectCommand({ Bucket, Key: A, Body: Buffer.from("texto ficticio gravado por cima") })); const vs = await listarVersoes(g.s3, Bucket, "trava/"); anota("gravar por cima não destrói o original", originais(vs).get(A)?.versao === v.versao && (await integro()), `${vs.filter((x) => x.chave === A).length} versões`);
    const vd = await poe(D), xd = await tenta(() => g.s.esconder(D)); anota("arquivo travado pode ser escondido (é assim que a limpeza funciona)", xd.aceitou, xd.d); anota("escondido, continua legível pela versão", await ler(le.s3, { Bucket, Key: D, VersionId: vd.versao }).then((x) => x.equals(texto(D)), () => false));
    const xl = await tenta(() => le.s3.send(new S.PutObjectCommand({ Bucket, Key: "trava/x.txt", Body: "x" }))); anota("a chave só de leitura não grava", !xl.aceitou && !xl.falhaDeRede, xl.d);
    const errada = criarCliente({ endpoint: mestra.s3, accessKeyId: g.id, secretAccessKey: `${g.segredo.slice(0, -1)}${g.segredo.endsWith("x") ? "y" : "x"}`, region: regiaoDe(mestra.s3) }), xe = await errada.send(new S.ListObjectsV2Command({ Bucket })).then(() => "aceitou", classificar); anota("chave errada é reconhecida como chave errada", xe === "credencial", xe);
    anota("recuperação depois do vencimento: só daqui a 24 horas, com `depois`", null); return { r };
  } finally { if (ks.length) await revogar(mestra, ks, anota); }
}
async function comBucket(mestra, abrir, sigilo, f) { const b = await mestra.balde(BUCKET); if (!b) throw new Error("o bucket de prova não existe (ainda não foi criado, ou já foi apagado)"); const { r, anota } = linhas(), k = await chave(mestra, abrir, b.bucketId, "copia", 3600, sigilo); try { await f({ r, anota, k, b }); } finally { await revogar(mestra, [k], anota); } return { r }; }
/** Maior trava ainda valendo, ou null. */
export async function aindaTravado(s3, vs, agora, balde = BUCKET) { let m = null; for (const v of vs.filter((x) => !x.marcador)) { const t = await trava(s3, { Bucket: balde, Key: v.chave, VersionId: v.versao }).catch((e) => { if (classificar(e) === "ausente" || /NoSuchObjectLock/.test(`${e?.name}${e?.Code}`)) return null; throw e; }); const ate = t ? new Date(t.RetainUntilDate) : null; if (ate && ate > agora && (!m || ate > m)) m = ate; } return m; }
export const depois = (mestra, abrir, sigilo = new Set(), agora = new Date()) => comBucket(mestra, abrir, sigilo, async ({ anota, k }) => {
  const vs = await listarVersoes(k.s3, BUCKET, ""), ate = await aindaTravado(k.s3, vs, agora); if (ate) { anota(`ainda travado até ${quando(ate)}: nada foi alterado. Rodar de novo depois disso`, null); return; }
  const v = originais(vs).get(A); if (!v) { anota("arquivo original encontrado depois do vencimento", false); return; } const alvo = { Bucket: BUCKET, Key: A, VersionId: v.versao }, t = await trava(k.s3, alvo);
  anota("a trava venceu na data marcada", new Date(t.RetainUntilDate) <= agora, `venceu em ${quando(t.RetainUntilDate)}`); anota("recuperação depois do vencimento: conteúdo idêntico ao gravado", await ler(k.s3, alvo).then((x) => x.equals(texto(A)), () => false));
  const x = await tenta(() => mestra.apagarVersao(A, v.versao)); anota("agora a chave mestra apaga: era a trava que impedia", x.aceitou, x.d);
  const d = vs.some((y) => y.chave === D && !y.marcador); anota(d ? "limpeza automática do arquivo escondido: ainda não rodou (o B2 leva de 1 a 2 dias)" : "limpeza automática apagou o arquivo escondido, só depois da trava", d ? null : true);
});
export const encerrar = (mestra, abrir, sigilo = new Set(), agora = new Date()) => comBucket(mestra, abrir, sigilo, async ({ anota, k, b }) => {
  const vs = await listarVersoes(k.s3, BUCKET, ""), ate = await aindaTravado(k.s3, vs, agora); if (ate) { anota(`ainda travado até ${quando(ate)}: nada foi apagado`, null); return; }
  if (!vs.some((y) => y.chave === D && !y.marcador)) anota("limpeza automática já tinha apagado o arquivo escondido", true); for (const v of vs) await mestra.apagarVersao(v.chave, v.versao); await mestra.apagarBalde(b.bucketId); anota("bucket de teste apagado por inteiro", !(await mestra.balde(BUCKET)), BUCKET);
});
/** Texto final, com a prova de que nenhuma credencial aparece nele. */
export function relatorio(modo, r, sigilo, balde = BUCKET) { let t = [`PROVA B2 — ${modo} — ${quando(Math.floor(Date.now() / 1000) * 1000)}`, `bucket ${balde}`, ...r.map((x) => `${x.ok === null ? "----" : x.ok ? "PASS" : "FAIL"} ${x.n}${x.d ? ` (${x.d})` : ""}`)].join("\n"), vazou = false; for (const s of sigilo) if (s && t.includes(s)) { vazou = true; t = t.split(s).join("[removido]"); } return { texto: `${t}\n${vazou ? "FAIL uma credencial apareceria aqui e foi removida: avisar" : "PASS nenhuma credencial neste resultado (conferido contra a mestra e as chaves de teste)"}`, ok: !vazou && !r.some((x) => x.ok === false) }; }

async function cli(modo) {
  if (!["iniciar", "depois", "encerrar"].includes(modo)) { console.log(APRESENTACAO); console.log("\nmodos: mostrar | iniciar | depois | encerrar"); return modo === "mostrar" ? 0 : 2; }
  const nao = recusar(); if (nao) { console.log(nao); return 1; } const t = terminal(), sigilo = new Set(); try {
    if (modo !== "depois") { console.log(modo === "iniciar" ? APRESENTACAO : `Vai apagar o bucket de teste ${BUCKET} e tudo dentro dele. Não tem volta.`); if ((await t.perguntar("\nPara continuar, digitar o nome do bucket: ")) !== BUCKET) { console.log("Nada foi feito."); return 1; } }
    const id = await t.perguntar("keyID da chave mestra: "), segredo = await t.perguntar("applicationKey da chave mestra (não aparece): ", true); sigilo.add(id).add(segredo); const abrir = (i, s) => entrar({ id: i, segredo: s });
    try { const mestra = exigirMestra(await abrir(id, segredo)), { r } = await { iniciar, depois, encerrar }[modo](mestra, abrir, sigilo), x = relatorio(modo, r, sigilo); console.log(`\n${x.texto}\n\nPode colar este resultado na conversa.`); return x.ok ? 0 : 1; }
    catch (e) { let m = explicar(e); for (const s of sigilo) if (s) m = m.split(s).join("[removido]"); console.log(`PAROU: ${m}`); return 1; }
  } finally { t.fechar(); }
}
if (process.argv[1]?.endsWith("prova_b2.mjs")) process.exit(await cli(process.argv[2]));
