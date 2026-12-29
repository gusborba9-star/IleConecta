// Cópia dos BYTES do Storage (os arquivos em si; o dump do PostgreSQL só leva os METADADOS) para um destino S3 externo.
// Propriedades garantidas (provadas em supabase/verify/verify_storage_bytes.mjs com S3 emulado de verdade, assinatura SigV4 incluída):
//  - APPEND-ONLY: este código nunca chama DeleteObject nem sobrescreve um objeto existente. Arquivo apagado na origem continua no backup.
//  - INCREMENTAL: só copia o que falta (compara tamanho e ETag da origem com o último manifesto); a segunda rodada sem mudanças não copia nada.
//  - VERSÕES: se o conteúdo mudou na origem, o novo vai para storage-versoes/<bucket>/<chave>/<sha256-16>, e o original fica intacto.
//  - SIGILO: na linha de comando cada arquivo é cifrado com `age` ANTES de sair (sufixo .age); o manifesto leva nomes e hashes, nunca conteúdo. O log não mostra nomes.
//  - INTEGRIDADE: o md5 lido é conferido com o ETag da origem, e o enviado com o ETag gravado no destino;
//    cada rodada grava uma lista storage-manifest/<execução>.json, presa ao dump da mesma execução por conjunto.mjs (chave, tamanho e sha256 do original; tamanho, ETag e sha256 do que foi gravado).
//  - TRAVA (`trava`, destino B2): cada objeto entra com Object Lock e é anotado pela VERSÃO; o que alguém escondeu ou gravou por cima não engana a cópia, a conferência nem a restauração;
//    a trava do que ainda existe na origem é renovada antes de vencer. O que saiu da origem deixa de ser renovado e, quando nenhuma cópia guardada o usa mais, é escondido (destino.mjs).
//  - VOLTA: arquivo que reaparece na origem depois de escondido é gravado em caminho novo; o antigo segue para a exclusão sem levar o novo junto.
//  - VERIFICAÇÃO: `verificar` relê do destino o que foi gravado na rodada (sha256), confere o resto por tamanho e ETag e compara com a lista atual da origem (nada faltando).
//  - RESTAURAÇÃO: `restaurar` recria os objetos num S3 alvo conferindo o sha256 e, se informado, as linhas de storage.objects do banco restaurado.
// Credenciais só por variável de ambiente; nunca impressas.
import { S3Client, ListBucketsCommand, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, HeadObjectCommand, CreateBucketCommand, HeadBucketCommand, ListObjectVersionsCommand, GetObjectRetentionCommand, PutObjectRetentionCommand } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { destinatarios, argsDe } from "./destinatarios.mjs";
import { nomeDosArquivos, sha256 } from "./conjunto.mjs";
import { TRAVA_MODO, diasDeTrava, explicar, originais, precisaRenovar, regiaoDe, travaAte } from "./b2.mjs";

export function criarCliente({ endpoint, accessKeyId, secretAccessKey, region = "us-east-1" }) {
  return new S3Client({ endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true, maxAttempts: 6, requestHandler: { connectionTimeout: 10000, requestTimeout: 120000, throwOnRequestTimeout: true },   // B2 pede nova tentativa em 429/503; sem prazo, uma conexão muda prenderia o job até o limite
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });   // vários destinos S3 (ex.: Backblaze B2) recusam os cabeçalhos x-amz-checksum que o SDK novo manda por padrão; a integridade é conferida aqui por sha256/md5
}
/** Leitura de uma cópia já baixada (espelho em disco), com a mesma interface do cliente S3: é o que a restauração isolada usa, sem rede. Só lê. */
export function clienteLocal(dir, prefixo = "") {
  const pre = prefixo ? `${prefixo}/` : "";                              // o espelho guarda os caminhos sem o prefixo do destino
  const raiz = resolve(dir), arq = (k) => { if (!k.startsWith(pre)) throw new Error("chave fora do espelho"); const p = resolve(raiz, k.slice(pre.length)); if (!p.startsWith(raiz + sep)) throw new Error("chave fora do espelho"); if (!existsSync(p)) throw new Error("NoSuchKey"); return p; };
  const anda = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }) : []).flatMap((e) => (e.isDirectory() ? anda(join(d, e.name)) : [join(d, e.name)]));
  return { send: async (c) => {
    const n = c.constructor.name, i = c.input;
    if (n === "GetObjectCommand") return { Body: [readFileSync(arq(i.Key))] };
    if (n === "HeadObjectCommand") return { ContentLength: statSync(arq(i.Key)).size };
    if (n === "ListObjectsV2Command") return { Contents: anda(raiz).map((p) => ({ Key: pre + p.slice(raiz.length + 1).split(sep).join("/"), Size: statSync(p).size })).filter((o) => o.Key.startsWith(i.Prefix ?? "")) };
    throw new Error(`espelho só de leitura: ${n} recusado`);
  } };
}
/** "DEST:bucket/prefixo" -> { bucket, prefixo } (o "DEST:" é o nome do remote do rclone usado no dump). */
export function destinoDeRemote(remote) {
  const m = /^[A-Za-z0-9_-]+:([^/]+)\/?(.*)$/.exec(String(remote ?? "").trim());
  if (!m) throw new Error("BACKUP_RCLONE_REMOTE inválido (esperado NOME:bucket[/prefixo])");
  return { bucket: m[1], prefixo: m[2].replace(/\/+$/, "") };
}
const norm = (e) => String(e ?? "").replace(/"/g, "");
const ehMd5 = (e) => /^[0-9a-f]{32}$/.test(norm(e));
const chaveDest = (pref, b, k) => `${pref ? pref + "/" : ""}storage/${b}/${k}`;
const chaveVersao = (pref, b, k, sha) => `${pref ? pref + "/" : ""}storage-versoes/${b}/${k}/${sha.slice(0, 16)}`;
const agoraTxt = (d) => { const i = d.toISOString(); return `${i.slice(0, 10)}/${i.slice(11, 13)}${i.slice(14, 16)}${i.slice(17, 19)}`; };

async function* listar(s3, Bucket, Prefix) {
  let token;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken: token }));
    for (const o of r.Contents ?? []) yield o;
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
}
/** Todas as versões e marcadores de um prefixo, no formato de b2.mjs. */
export async function listarVersoes(s3, Bucket, Prefix) {
  const out = []; let k, v;
  do {
    const r = await s3.send(new ListObjectVersionsCommand({ Bucket, Prefix, KeyMarker: k, VersionIdMarker: v })), quando = (o) => new Date(o.LastModified ?? 0).getTime();
    for (const o of r.Versions ?? []) out.push({ chave: o.Key, versao: o.VersionId, etag: norm(o.ETag), tamanho: Number(o.Size), marcador: false, atual: !!o.IsLatest, quando: quando(o) });
    for (const o of r.DeleteMarkers ?? []) out.push({ chave: o.Key, versao: o.VersionId, marcador: true, atual: !!o.IsLatest, quando: quando(o) });
    if (r.IsTruncated && !r.NextKeyMarker) throw new Error("listagem de versões interrompida pelo destino"); k = r.IsTruncated ? r.NextKeyMarker : undefined; v = r.IsTruncated ? r.NextVersionIdMarker : undefined;
  } while (k);
  return out;
}
/** Grava com trava e só aceita depois de reler do destino: mesmo tamanho, mesmo md5, versão própria e trava valendo até a data pedida. */
export async function gravarTravado(s3, { Bucket, Key, corpo, dias, agora, tipo = {} }) {
  const md5 = createHash("md5").update(corpo).digest(), ate = travaAte(agora, dias);
  const p = await s3.send(new PutObjectCommand({ Bucket, Key, Body: corpo, ContentLength: corpo.length, ContentMD5: md5.toString("base64"), ObjectLockMode: TRAVA_MODO, ObjectLockRetainUntilDate: ate, ...tipo })), VersionId = p.VersionId;
  if (!VersionId) throw new Error("o destino não devolveu a versão gravada: bucket sem versões");
  const h = await s3.send(new HeadObjectCommand({ Bucket, Key, VersionId }));
  if (Number(h.ContentLength) !== corpo.length) throw new Error("integridade: tamanho gravado difere");
  if (norm(h.ETag) !== md5.toString("hex")) throw new Error("integridade: ETag do destino difere do md5 enviado");
  const r = (await s3.send(new GetObjectRetentionCommand({ Bucket, Key, VersionId })).catch((e) => { throw new Error(`trava não confirmada pelo destino: ${explicar(e)}`); })).Retention;
  if (r?.Mode !== TRAVA_MODO || !(new Date(r.RetainUntilDate).getTime() >= ate.getTime())) throw new Error("a trava gravada não é a pedida");
  return { versao: VersionId, etag: md5.toString("hex"), tamanho: corpo.length, trava_ate: ate.toISOString() };
}
const todos = async (s3, Bucket, Prefix) => { const out = []; for await (const o of listar(s3, Bucket, Prefix)) out.push(o); return out; };

async function lerComHash(s3, Bucket, Key, VersionId) {
  const r = await s3.send(new GetObjectCommand({ Bucket, Key, VersionId }));
  const sha = createHash("sha256"), md5 = createHash("md5"); const partes = []; let n = 0;
  for await (const c of r.Body) { sha.update(c); md5.update(c); partes.push(c); n += c.length; }
  return { corpo: Buffer.concat(partes, n), sha256: sha.digest("hex"), md5: md5.digest("hex"), bytes: n, tipo: tipoDe(r) };
}
/** Tipo e cache do arquivo: sem eles a restauração é recusada pelos buckets que só aceitam imagem/PDF/áudio (allowed_mime_types). */
const tipoDe = (r) => ({ ...(r.ContentType ? { ContentType: r.ContentType } : {}), ...(r.CacheControl ? { CacheControl: r.CacheControl } : {}) });

/** Cifra/decifra com `age` (binário, sem arquivo temporário). Só a chave PÚBLICA existe no runner; a privada fica com o proprietário. */
const age = (args, corpo) => { const r = spawnSync("age", args, { input: corpo, maxBuffer: 1 << 30 }); if (r.error || r.status !== 0) throw new Error(`age falhou: ${String(r.error?.message ?? r.stderr).slice(0, 160)}`); return r.stdout; };
export const cifradorAge = (recipient) => (corpo) => age(argsDe(recipient), corpo);
export const decifradorAge = (arquivoDaChave) => (corpo) => age(["-d", "-i", arquivoDaChave], corpo);
/** Nome do arquivo para log: o repositório é público e o caminho leva id de pessoa e nome de arquivo. */
export const paraLog = (b, k) => `${b}/#${createHash("sha256").update(k).digest("hex").slice(0, 12)}`;

/** Grava numa chave NOVA do destino (cifrado, se houver `cifrar`) e confere o que ficou gravado. */
async function gravar({ dst, bucket, chave, lido, cifrar, trava }) {
  const corpo = cifrar ? cifrar(lido.corpo) : lido.corpo, md5 = createHash("md5").update(corpo).digest("hex");
  if (trava) { const g = await gravarTravado(dst, { Bucket: bucket, Key: chave, corpo, dias: trava.dias, agora: trava.agora, tipo: lido.tipo }); return { destino: chave, destino_versao: g.versao, trava_ate: g.trava_ate, destino_tamanho: g.tamanho, destino_etag: g.etag, destino_sha256: createHash("sha256").update(corpo).digest("hex") }; }
  await dst.send(new PutObjectCommand({ Bucket: bucket, Key: chave, Body: corpo, ContentLength: corpo.length, ...lido.tipo }));
  const h = await dst.send(new HeadObjectCommand({ Bucket: bucket, Key: chave }));
  if (Number(h.ContentLength) !== corpo.length) throw new Error("integridade: tamanho gravado difere");
  if (ehMd5(h.ETag) && norm(h.ETag) !== md5) throw new Error("integridade: ETag do destino difere do md5 enviado");
  return { destino: chave, destino_tamanho: corpo.length, destino_etag: norm(h.ETag), destino_sha256: createHash("sha256").update(corpo).digest("hex") };
}

/** Copia o que falta. O que já foi copiado é reconhecido pelo ÚLTIMO manifesto (ETag da origem), porque o objeto cifrado não tem o ETag do original;
 *  assim um arquivo trocado na origem também não é baixado de novo a cada hora (a cota de saída do Supabase é limitada). */
export async function copiar({ src, dst, destinoBucket, prefixo = "", agora = new Date(), log = () => {}, cifrar = null, execucao = null, travar = false }) {
  const trava = travar ? { dias: diasDeTrava("storage/"), agora } : null;
  const buckets = (await src.send(new ListBucketsCommand({}))).Buckets?.map((b) => b.Name) ?? [], ext = cifrar ? ".age" : "";
  const man = { ...(execucao ? { execucao } : {}), quando: agora.toISOString(), cifrado: !!cifrar, ...(trava ? { travado: true } : {}), buckets: [], resumo: { ...(trava ? { travas_renovadas: 0, travas_nao_renovadas: 0 } : {}), copiados: 0, ignorados: 0, versoes: 0, falhas: 0, bytes: 0 } };
  const ultimo = await ultimoManifesto({ dst, destinoBucket, prefixo, travado: travar }), atual = new Map(), original = new Map();
  if (ultimo) for (const b of JSON.parse((await lerComHash(dst, destinoBucket, ultimo.chave, ultimo.versao)).corpo.toString("utf8")).buckets) for (const o of b.objetos) {
    if (o.acao === "falha") continue;
    if (o.etag_origem && o.acao !== "original_preservado") atual.set(`${b.nome}/${o.chave}`, o);
    if (o.destino === chaveDest(prefixo, b.nome, o.chave) + ext) original.set(`${b.nome}/${o.chave}`, o);
  }
  // com trava, "está no destino" quer dizer: a versão anotada ainda existe, mesmo que alguém a tenha escondido ou gravado outra por cima
  const mapa = async (p) => { if (!trava) return (await todos(dst, destinoBucket, p)).map((o) => [o.Key, o]); const vs = await listarVersoes(dst, destinoBucket, p), fora = new Set(vs.filter((v) => v.marcador && v.atual).map((v) => v.chave)); return [...originais(vs)].map(([k, v]) => [k, { Key: k, escondido: fora.has(k), Size: v.tamanho, ETag: v.etag, versao: v.versao, versoes: new Set(v.todas.map((x) => x.versao)) }]); };
  const vive = (m, r) => !!r && (trava ? !!m.get(r.destino)?.versoes.has(r.destino_versao) : m.has(r.destino));
  const renovar = async (r) => {
    if (!trava || !precisaRenovar(r.trava_ate, agora)) return r;
    const ate = travaAte(agora, trava.dias); try { await dst.send(new PutObjectRetentionCommand({ Bucket: destinoBucket, Key: r.destino, VersionId: r.destino_versao, Retention: { Mode: TRAVA_MODO, RetainUntilDate: ate } })); man.resumo.travas_renovadas++; return { ...r, trava_ate: ate.toISOString() }; } catch { man.resumo.travas_nao_renovadas++; return r; }
  };
  for (const b of buckets) {
    const noDestino = new Map([...await mapa(chaveDest(prefixo, b, "")), ...await mapa(chaveVersao(prefixo, b, "", "").replace(/\/+$/, "/"))]);
    const itens = [];
    for await (const o of listar(src, b)) {
      const id = `${b}/${o.Key}`, kDest = chaveDest(prefixo, b, o.Key) + ext, orig = original.get(id), ex0 = trava && orig && !vive(noDestino, orig) ? undefined : noDestino.get(kDest), voltou = !orig && !!ex0?.escondido, ex = voltou ? undefined : ex0, ant = atual.get(id), etag = norm(o.ETag);
      const preservado = async () => ({ ...await renovar(orig ?? { chave: o.Key, destino: kDest, ...(trava ? { destino_versao: ex.versao } : {}), destino_tamanho: Number(ex.Size), destino_etag: norm(ex.ETag) }), acao: "original_preservado" });
      try {
        if (etag && ant?.etag_origem === etag && ant.tamanho === Number(o.Size) && vive(noDestino, ant)) {
          const ehOriginal = ant.destino === kDest; if (!ehOriginal && ex) itens.push(await preservado());
          itens.push({ ...await renovar(ant), acao: ehOriginal || !ex ? "ignorado" : "versao_ja_existia" }); man.resumo.ignorados++; continue;   // sem o original, é ela que se restaura
        }
        const l = await lerComHash(src, b, o.Key);
        if (ehMd5(etag) && etag !== l.md5) throw new Error("integridade: md5 lido difere do ETag da origem");
        const item = { chave: o.Key, tipo: l.tipo, tamanho: l.bytes, md5: l.md5, sha256: l.sha256, etag_origem: etag };
        const base = chaveVersao(prefixo, b, o.Key, l.sha256), kV = (noDestino.get(base + ext)?.escondido ? `${base}-${agora.toISOString().slice(0, 10)}` : base) + ext;
        if (!ex) { itens.push({ ...item, ...await gravar({ dst, bucket: destinoBucket, chave: voltou ? kV : kDest, lido: l, cifrar, trava }), acao: "copiado" }); man.resumo.copiados++; man.resumo.bytes += l.bytes; continue; }
        // mudou na origem: guarda como VERSÃO, o original do backup fica como está
        const tem = noDestino.get(kV);
        const g = tem ? { destino: kV, ...(trava ? { destino_versao: tem.versao } : {}), destino_tamanho: Number(tem.Size), destino_etag: norm(tem.ETag), destino_sha256: (await lerComHash(dst, destinoBucket, kV, tem.versao)).sha256 } : await gravar({ dst, bucket: destinoBucket, chave: kV, lido: l, cifrar, trava });
        itens.push(await preservado(), { ...item, ...g, acao: tem ? "versao_ja_existia" : "versao" }); if (tem) man.resumo.ignorados++; else { man.resumo.versoes++; man.resumo.bytes += l.bytes; }
      } catch (e) { man.resumo.falhas++; itens.push({ chave: o.Key, erro: explicar(e), acao: "falha" }); log(`falha ${paraLog(b, o.Key)}: ${explicar(e)}`); }
    }
    man.buckets.push({ nome: b, objetos: itens });
  }
  let chaveMan = `${prefixo ? prefixo + "/" : ""}${execucao ? nomeDosArquivos(execucao) : `storage-manifest/${agoraTxt(agora)}.json`}`;
  if (execucao && await dst.send(new HeadObjectCommand({ Bucket: destinoBucket, Key: chaveMan })).then(() => true, () => false)) throw new Error("já existe uma lista de arquivos com o identificador desta execução");
  if (!execucao) for (let n = 2; await dst.send(new HeadObjectCommand({ Bucket: destinoBucket, Key: chaveMan })).then(() => true, () => false); n++) chaveMan = `${prefixo ? prefixo + "/" : ""}storage-manifest/${agoraTxt(agora)}-${n}.json`;   // nunca sobrescreve um manifesto
  const corpoMan = Buffer.from(JSON.stringify(man));
  if (trava) man.manifesto_versao = (await gravarTravado(dst, { Bucket: destinoBucket, Key: chaveMan, corpo: corpoMan, dias: trava.dias, agora, tipo: { ContentType: "application/json" } })).versao;
  else await dst.send(new PutObjectCommand({ Bucket: destinoBucket, Key: chaveMan, Body: corpoMan, ContentType: "application/json" }));
  man.manifesto = chaveMan; man.manifesto_sha256 = sha256(corpoMan);
  return man;
}

/** Confere no destino: (1) cada objeto do manifesto (os gravados nesta rodada são relidos inteiros, sha256; os demais por tamanho e ETag); (2) nada que existe hoje na origem está faltando. */
export async function verificar({ src = null, dst, destinoBucket, prefixo = "", manifesto, manifestoVersao }) {
  const man = JSON.parse((await lerComHash(dst, destinoBucket, manifesto, manifestoVersao)).corpo.toString("utf8")), ext = man.cifrado ? ".age" : "";
  const problemas = [], presentes = new Set(); let conferidos = 0;
  // Com versões, tamanho e ETag dos arquivos que já estavam lá vêm da listagem (1 chamada por mil versões), e não de uma consulta por arquivo: o B2 dá 2.500 consultas grátis por dia.
  const listadas = new Map(); if (man.travado) for (const p of ["storage/", "storage-versoes/"]) for (const v of await listarVersoes(dst, destinoBucket, `${prefixo ? prefixo + "/" : ""}${p}`)) if (!v.marcador) listadas.set(`${v.chave}\n${v.versao}`, v);
  for (const b of man.buckets) for (const o of b.objetos) {
    if (o.acao === "falha") { problemas.push(`falha registrada: ${b.nome}/${o.chave}`); continue; }
    const v = listadas.get(`${o.destino}\n${o.destino_versao}`), h = man.travado ? (v ? { ContentLength: v.tamanho, ETag: v.etag } : null) : await dst.send(new HeadObjectCommand({ Bucket: destinoBucket, Key: o.destino, VersionId: o.destino_versao })).catch(() => null);
    if (!h) { problemas.push(`ausente no destino: ${o.destino}`); continue; }
    if (Number(h.ContentLength) !== o.destino_tamanho) { problemas.push(`tamanho difere: ${o.destino}`); continue; }
    if (/^(copiado|versao)$/.test(o.acao)) { const l = await lerComHash(dst, destinoBucket, o.destino, o.destino_versao); if (l.sha256 !== o.destino_sha256) { problemas.push(`sha256 difere (corrompido): ${o.destino}`); continue; } }
    else if (norm(h.ETag) !== o.destino_etag) { problemas.push(`ETag difere: ${o.destino}`); continue; }
    conferidos++; presentes.add(`${b.nome}/${o.chave}`);   // onde quer que esteja gravado
  }
  let faltandoNoBackup = 0;
  if (src) {
    for (const b of (await src.send(new ListBucketsCommand({}))).Buckets?.map((x) => x.Name) ?? []) {
      const p = chaveDest(prefixo, b, ""), dest = new Set(man.travado ? originais(await listarVersoes(dst, destinoBucket, p)).keys() : (await todos(dst, destinoBucket, p)).map((o) => o.Key));
      for await (const o of listar(src, b)) if (!presentes.has(`${b}/${o.Key}`) && !dest.has(chaveDest(prefixo, b, o.Key) + ext)) { faltandoNoBackup++; problemas.push(`origem tem e o backup não: ${b}/${o.Key}`); }
    }
  }
  return { conferidos, faltandoNoBackup, problemas };
}

/** Recria os objetos do backup num S3 ALVO (descartável ou o projeto restaurado). Confere o sha256 do manifesto. Versões só com incluirVersoes. */
export async function restaurar({ dst, destinoBucket, prefixo = "", alvo, manifesto, manifestoVersao, incluirVersoes = false, criarBuckets = true, decifrar = null }) {
  const man = JSON.parse((await lerComHash(dst, destinoBucket, manifesto, manifestoVersao)).corpo.toString("utf8"));
  if (man.cifrado && !decifrar) throw new Error("os arquivos do backup estão cifrados: informe a chave privada (BACKUP_AGE_KEY_FILE)");
  const out = { restaurados: 0, problemas: [] };
  // o estado a restaurar é o do ÚLTIMO manifesto de cada chave; quem chama passa o manifesto desejado
  for (const b of man.buckets) {
    if (criarBuckets) { const ex = await alvo.send(new HeadBucketCommand({ Bucket: b.nome })).then(() => true, () => false); if (!ex) await alvo.send(new CreateBucketCommand({ Bucket: b.nome })); }
    const versaoDe = new Map(b.objetos.filter((o) => /^versao/.test(o.acao)).map((o) => [o.chave, o]));
    for (const o of b.objetos) {
      if (o.acao === "falha" || /^versao/.test(o.acao)) continue;          // versões só entram pelo mapa abaixo
      const escolhido = incluirVersoes && versaoDe.has(o.chave) ? versaoDe.get(o.chave) : o;   // "mais recente" = a versão, se houver
      const l = await lerComHash(dst, destinoBucket, escolhido.destino, escolhido.destino_versao); let corpo;
      try { corpo = man.cifrado ? decifrar(l.corpo) : l.corpo; } catch { out.problemas.push(`não decifra: ${b.nome}/${o.chave}`); continue; }
      if (escolhido.sha256 && createHash("sha256").update(corpo).digest("hex") !== escolhido.sha256) { out.problemas.push(`sha256 difere ao restaurar: ${b.nome}/${o.chave}`); continue; }
      await alvo.send(new PutObjectCommand({ Bucket: b.nome, Key: o.chave, Body: corpo, ContentLength: corpo.length, ...(escolhido.tipo ?? l.tipo) }));
      out.restaurados++;
    }
  }
  return out;
}

/** Confere linhas de storage.objects (do banco restaurado) contra os bytes do alvo: nada faltando, tamanhos iguais. */
export async function conferirMetadados({ alvo, linhas }) {
  const r = { ok: 0, faltando: [], tamanhoDiferente: [] };
  for (const l of linhas) {
    const h = await alvo.send(new HeadObjectCommand({ Bucket: l.bucket_id, Key: l.name })).catch(() => null);
    if (!h) { r.faltando.push(`${l.bucket_id}/${l.name}`); continue; }
    if (l.size !== null && l.size !== undefined && Number(h.ContentLength) !== Number(l.size)) { r.tamanhoDiferente.push(`${l.bucket_id}/${l.name}`); continue; }
    r.ok++;
  }
  return r;
}

/** Manifesto mais novo do destino (as chaves são data/hora UTC: a ordem alfabética é a cronológica). */
export async function ultimoManifesto({ dst, destinoBucket, prefixo = "", travado = false }) {
  const p = `${prefixo ? prefixo + "/" : ""}storage-manifest/`, l = travado ? [...originais(await listarVersoes(dst, destinoBucket, p))].map(([chave, v]) => ({ chave, versao: v.versao })) : (await todos(dst, destinoBucket, p)).map((o) => ({ chave: o.Key }));
  return l.sort((a, b) => (a.chave < b.chave ? -1 : 1)).at(-1) ?? null;
}

// ---- linha de comando: backup | restaurar (credenciais por ambiente) ----
const cli = async () => {
  const env = process.env, modo = process.argv[2];
  const espelho = modo === "restaurar" && env.BACKUP_ESPELHO_DIR;
  const { bucket, prefixo } = espelho ? { bucket: "espelho", prefixo: env.BACKUP_ESPELHO_PREFIXO ?? "" } : destinoDeRemote(env.BACKUP_RCLONE_REMOTE);
  const dst = espelho ? clienteLocal(espelho, prefixo) : criarCliente({ endpoint: env.BACKUP_DEST_ENDPOINT, accessKeyId: env.BACKUP_DEST_ACCESS_KEY_ID, secretAccessKey: env.BACKUP_DEST_SECRET_ACCESS_KEY, region: env.BACKUP_DEST_REGION || regiaoDe(env.BACKUP_DEST_ENDPOINT) });
  const src = criarCliente({ endpoint: env.BACKUP_S3_ENDPOINT, accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID, secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY, region: env.BACKUP_S3_REGION || "us-east-1" });
  if (modo === "backup") {
    if (!destinatarios(env.BACKUP_AGE_RECIPIENT)) { console.log("::error::BACKUP_AGE_RECIPIENT ausente ou inválido: os arquivos só saem cifrados."); return 1; }
    const m = await copiar({ src, dst, cifrar: cifradorAge(env.BACKUP_AGE_RECIPIENT), destinoBucket: bucket, prefixo, execucao: env.BACKUP_EXECUCAO || null, travar: env.BACKUP_TRAVAR === "true", log: (x) => console.log(`::warning::${x}`) });
    console.log(`bytes do Storage: ${m.resumo.copiados} copiado(s), ${m.resumo.ignorados} já presentes, ${m.resumo.versoes} versão(ões), ${m.resumo.falhas} falha(s), ${m.resumo.bytes} bytes; manifesto ${m.manifesto}`);
    if (m.resumo.travas_renovadas) console.log(`trava renovada em ${m.resumo.travas_renovadas} arquivo(s)`); if (m.resumo.travas_nao_renovadas) console.log(`::warning::trava NÃO renovada em ${m.resumo.travas_nao_renovadas} arquivo(s): conferir a permissão writeFileRetentions`);
    const v = await verificar({ src, dst, destinoBucket: bucket, prefixo, manifesto: m.manifesto, manifestoVersao: m.manifesto_versao });
    console.log(`verificação: ${v.conferidos} conferidos, ${v.problemas.length} problema(s)`); 
    const porTipo = {}; for (const p of v.problemas) { const t = p.split(":")[0]; porTipo[t] = (porTipo[t] ?? 0) + 1; }
    for (const [t, n] of Object.entries(porTipo)) console.log(`::error::${t}: ${n} arquivo(s)`);   // sem nomes: o log do repositório é público; os nomes estão no manifesto
    if (m.resumo.falhas || v.problemas.length) return 1;
    if (env.BACKUP_ARQUIVOS_SAIDA) writeFileSync(env.BACKUP_ARQUIVOS_SAIDA, JSON.stringify({ nome: m.manifesto.slice(prefixo ? prefixo.length + 1 : 0), sha256: m.manifesto_sha256, ...(m.manifesto_versao ? { versao_id: m.manifesto_versao } : {}), conferidos: v.conferidos }));
    return 0;
  }
  if (modo === "restaurar") { // reenvia os arquivos ao projeto RESTAURADO (RESTAURAR_S3_*); nunca à produção
    if (!env.RESTAURAR_S3_ENDPOINT || env.RESTAURAR_S3_ENDPOINT.includes("filsjhnfrpnqukedlkhf")) { console.log("::error::RESTAURAR_S3_ENDPOINT ausente ou do projeto de produção: recusado."); return 1; }
    const alvo = criarCliente({ endpoint: env.RESTAURAR_S3_ENDPOINT, accessKeyId: env.RESTAURAR_S3_ACCESS_KEY_ID, secretAccessKey: env.RESTAURAR_S3_SECRET_ACCESS_KEY, region: env.RESTAURAR_S3_REGION || "us-east-1" });
    const manifesto = process.argv[3] ?? (await ultimoManifesto({ dst, destinoBucket: bucket, prefixo }))?.chave;
    if (!manifesto) { console.log("::error::nenhum manifesto no destino do backup"); return 1; }
    const r = await restaurar({ dst, destinoBucket: bucket, prefixo, alvo, manifesto, incluirVersoes: true, criarBuckets: false, decifrar: env.BACKUP_AGE_KEY_FILE ? decifradorAge(env.BACKUP_AGE_KEY_FILE) : null }); // os buckets já vieram do banco, com as regras deles
    console.log(`restauração dos arquivos: ${r.restaurados} reenviado(s), ${r.problemas.length} problema(s); manifesto ${manifesto}`); for (const p of r.problemas.slice(0, 20)) console.log(`::error::${p}`);
    return r.problemas.length ? 1 : 0;
  }
  console.log("modos: backup (copia e confere) | restaurar [manifesto]. Ver BACKUP_HORARIO_RPO.md"); return 2;
};
if (/(^|[\\/])storage_bytes\.mjs$/.test(process.argv[1] ?? "")) process.exit(await cli().catch((e) => { console.log(`::error::${explicar(e)}`); return 1; }));
