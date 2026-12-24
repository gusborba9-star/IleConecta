// Cópia dos BYTES do Storage (os arquivos em si; o dump do PostgreSQL só leva os METADADOS) para um destino S3 externo.
// Propriedades garantidas (provadas em supabase/verify/verify_storage_bytes.mjs com S3 emulado de verdade, assinatura SigV4 incluída):
//  - APPEND-ONLY: este código nunca chama DeleteObject nem sobrescreve um objeto existente. Arquivo apagado na origem continua no backup.
//  - INCREMENTAL: só copia o que falta (compara tamanho e ETag/MD5); a segunda rodada sem mudanças não copia nada.
//  - VERSÕES: se o conteúdo mudou na origem, o novo vai para storage-versoes/<bucket>/<chave>/<sha256-16>, e o original fica intacto.
//  - INTEGRIDADE: sha256 e md5 calculados durante a leitura; o md5 é conferido com o ETag da origem E com o ETag gravado no destino;
//    cada rodada grava um manifesto storage-manifest/AAAA-MM-DD/HHMM.json (chave, tamanho, sha256, md5, destino).
//  - VERIFICAÇÃO: `verificar` relê o destino e compara com o manifesto (sha256) e com a lista atual da origem (nada faltando).
//  - RESTAURAÇÃO: `restaurar` recria os objetos num S3 alvo conferindo o sha256 e, se informado, as linhas de storage.objects do banco restaurado.
// Credenciais só por variável de ambiente; nunca impressas.
import { S3Client, ListBucketsCommand, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, HeadObjectCommand, CreateBucketCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";

export function criarCliente({ endpoint, accessKeyId, secretAccessKey, region = "us-east-1" }) {
  return new S3Client({ endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true, maxAttempts: 4 });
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
const todos = async (s3, Bucket, Prefix) => { const out = []; for await (const o of listar(s3, Bucket, Prefix)) out.push(o); return out; };

async function lerComHash(s3, Bucket, Key) {
  const r = await s3.send(new GetObjectCommand({ Bucket, Key }));
  const sha = createHash("sha256"), md5 = createHash("md5"); const partes = []; let n = 0;
  for await (const c of r.Body) { sha.update(c); md5.update(c); partes.push(c); n += c.length; }
  return { corpo: Buffer.concat(partes, n), sha256: sha.digest("hex"), md5: md5.digest("hex"), bytes: n, tipo: tipoDe(r) };
}
/** Tipo e cache do arquivo: sem eles a restauração é recusada pelos buckets que só aceitam imagem/PDF/áudio (allowed_mime_types). */
const tipoDe = (r) => ({ ...(r.ContentType ? { ContentType: r.ContentType } : {}), ...(r.CacheControl ? { CacheControl: r.CacheControl } : {}) });

/** Copia um objeto da origem para a chave de destino (nunca sobrescreve). Devolve {sha256, md5, bytes}. */
async function copiarObjeto({ src, dst, bSrc, kSrc, bDst, kDst, etagOrigem }) {
  const l = await lerComHash(src, bSrc, kSrc);
  if (ehMd5(etagOrigem) && norm(etagOrigem) !== l.md5) throw new Error(`integridade: md5 lido difere do ETag da origem (${bSrc}/${kSrc})`);
  await dst.send(new PutObjectCommand({ Bucket: bDst, Key: kDst, Body: l.corpo, ContentLength: l.bytes, ...l.tipo }));
  const h = await dst.send(new HeadObjectCommand({ Bucket: bDst, Key: kDst }));
  if (Number(h.ContentLength) !== l.bytes) throw new Error(`integridade: tamanho gravado difere (${kDst})`);
  if (ehMd5(h.ETag) && norm(h.ETag) !== l.md5) throw new Error(`integridade: ETag do destino difere do md5 lido (${kDst})`);
  return { sha256: l.sha256, md5: l.md5, bytes: l.bytes };
}

export async function copiar({ src, dst, destinoBucket, prefixo = "", agora = new Date(), log = () => {} }) {
  const buckets = (await src.send(new ListBucketsCommand({}))).Buckets?.map((b) => b.Name) ?? [];
  const man = { quando: agora.toISOString(), buckets: [], resumo: { copiados: 0, ignorados: 0, versoes: 0, falhas: 0, bytes: 0 } };
  for (const b of buckets) {
    const existentes = new Map((await todos(dst, destinoBucket, chaveDest(prefixo, b, ""))).map((o) => [o.Key, o]));
    const itens = [];
    for await (const o of listar(src, b)) {
      const kDest = chaveDest(prefixo, b, o.Key); const ex = existentes.get(kDest);
      try {
        if (ex && Number(ex.Size) === Number(o.Size) && norm(ex.ETag) === norm(o.ETag)) { itens.push({ chave: o.Key, tamanho: Number(o.Size), md5: ehMd5(o.ETag) ? norm(o.ETag) : null, sha256: null, destino: kDest, acao: "ignorado" }); man.resumo.ignorados++; continue; }
        if (!ex) {
          const r = await copiarObjeto({ src, dst, bSrc: b, kSrc: o.Key, bDst: destinoBucket, kDst: kDest, etagOrigem: o.ETag });
          itens.push({ chave: o.Key, tamanho: r.bytes, md5: r.md5, sha256: r.sha256, destino: kDest, acao: "copiado" }); man.resumo.copiados++; man.resumo.bytes += r.bytes; continue;
        }
        // mudou na origem: guarda como VERSÃO, o original do backup fica como está
        const l = await lerComHash(src, b, o.Key); const kV = chaveVersao(prefixo, b, o.Key, l.sha256);
        const jaTem = await dst.send(new HeadObjectCommand({ Bucket: destinoBucket, Key: kV })).then(() => true, () => false);
        if (!jaTem) { await dst.send(new PutObjectCommand({ Bucket: destinoBucket, Key: kV, Body: l.corpo, ContentLength: l.bytes, ...l.tipo })); man.resumo.bytes += l.bytes; }
        itens.push({ chave: o.Key, tamanho: Number(ex.Size), md5: ehMd5(ex.ETag) ? norm(ex.ETag) : null, sha256: null, destino: kDest, acao: "original_preservado" });
        itens.push({ chave: o.Key, tamanho: l.bytes, md5: l.md5, sha256: l.sha256, destino: kV, acao: jaTem ? "versao_ja_existia" : "versao" }); if (!jaTem) man.resumo.versoes++; else man.resumo.ignorados++;
      } catch (e) { man.resumo.falhas++; itens.push({ chave: o.Key, erro: String(e.message ?? e).slice(0, 200), acao: "falha" }); log(`falha ${b}/${o.Key}: ${e.message}`); }
    }
    man.buckets.push({ nome: b, objetos: itens });
  }
  let chaveMan = `${prefixo ? prefixo + "/" : ""}storage-manifest/${agoraTxt(agora)}.json`;
  for (let n = 2; await dst.send(new HeadObjectCommand({ Bucket: destinoBucket, Key: chaveMan })).then(() => true, () => false); n++) chaveMan = `${prefixo ? prefixo + "/" : ""}storage-manifest/${agoraTxt(agora)}-${n}.json`;   // nunca sobrescreve um manifesto
  await dst.send(new PutObjectCommand({ Bucket: destinoBucket, Key: chaveMan, Body: Buffer.from(JSON.stringify(man)), ContentType: "application/json" }));
  man.manifesto = chaveMan;
  return man;
}

/** Relê o destino e confere: (1) cada objeto do manifesto (sha256 quando houver, senão ETag/md5); (2) nada que existe hoje na origem está faltando. */
export async function verificar({ src = null, dst, destinoBucket, prefixo = "", manifesto }) {
  const man = JSON.parse((await lerComHash(dst, destinoBucket, manifesto)).corpo.toString("utf8"));
  const problemas = []; let conferidos = 0;
  for (const b of man.buckets) for (const o of b.objetos) {
    if (o.acao === "falha") { problemas.push(`falha registrada: ${b.nome}/${o.chave}`); continue; }
    const h = await dst.send(new HeadObjectCommand({ Bucket: destinoBucket, Key: o.destino })).catch(() => null);
    if (!h) { problemas.push(`ausente no destino: ${o.destino}`); continue; }
    if (Number(h.ContentLength) !== o.tamanho) { problemas.push(`tamanho difere: ${o.destino}`); continue; }
    if (o.sha256) { const l = await lerComHash(dst, destinoBucket, o.destino); if (l.sha256 !== o.sha256) { problemas.push(`sha256 difere (corrompido): ${o.destino}`); continue; } }
    else if (o.md5 && ehMd5(h.ETag) && norm(h.ETag) !== o.md5) { problemas.push(`ETag difere: ${o.destino}`); continue; }
    conferidos++;
  }
  let faltandoNoBackup = 0;
  if (src) {
    for (const b of (await src.send(new ListBucketsCommand({}))).Buckets?.map((x) => x.Name) ?? []) {
      const dest = new Set((await todos(dst, destinoBucket, chaveDest(prefixo, b, ""))).map((o) => o.Key));
      for await (const o of listar(src, b)) if (!dest.has(chaveDest(prefixo, b, o.Key))) { faltandoNoBackup++; problemas.push(`origem tem e o backup não: ${b}/${o.Key}`); }
    }
  }
  return { conferidos, faltandoNoBackup, problemas };
}

/** Recria os objetos do backup num S3 ALVO (descartável ou o projeto restaurado). Confere o sha256 do manifesto. Versões só com incluirVersoes. */
export async function restaurar({ dst, destinoBucket, prefixo = "", alvo, manifesto, incluirVersoes = false, criarBuckets = true }) {
  const man = JSON.parse((await lerComHash(dst, destinoBucket, manifesto)).corpo.toString("utf8"));
  const out = { restaurados: 0, problemas: [] };
  // o estado a restaurar é o do ÚLTIMO manifesto de cada chave; quem chama passa o manifesto desejado
  for (const b of man.buckets) {
    if (criarBuckets) { const ex = await alvo.send(new HeadBucketCommand({ Bucket: b.nome })).then(() => true, () => false); if (!ex) await alvo.send(new CreateBucketCommand({ Bucket: b.nome })); }
    const versaoDe = new Map(b.objetos.filter((o) => /^versao/.test(o.acao)).map((o) => [o.chave, o]));
    for (const o of b.objetos) {
      if (o.acao === "falha" || /^versao/.test(o.acao)) continue;          // versões só entram pelo mapa abaixo
      const escolhido = incluirVersoes && versaoDe.has(o.chave) ? versaoDe.get(o.chave) : o;   // "mais recente" = a versão, se houver
      const l = await lerComHash(dst, destinoBucket, escolhido.destino);
      if (escolhido.sha256 && l.sha256 !== escolhido.sha256) { out.problemas.push(`sha256 difere ao restaurar: ${b.nome}/${o.chave}`); continue; }
      if (!escolhido.sha256 && escolhido.md5 && l.md5 !== escolhido.md5) { out.problemas.push(`md5 difere ao restaurar: ${b.nome}/${o.chave}`); continue; }
      await alvo.send(new PutObjectCommand({ Bucket: b.nome, Key: o.chave, Body: l.corpo, ContentLength: l.bytes, ...l.tipo }));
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
export async function ultimoManifesto({ dst, destinoBucket, prefixo = "" }) {
  const l = (await todos(dst, destinoBucket, `${prefixo ? prefixo + "/" : ""}storage-manifest/`)).map((o) => o.Key).sort();
  return l.at(-1) ?? null;
}

// ---- linha de comando: backup | restaurar (credenciais por ambiente) ----
const cli = async () => {
  const env = process.env, modo = process.argv[2];
  const { bucket, prefixo } = destinoDeRemote(env.BACKUP_RCLONE_REMOTE);
  const dst = criarCliente({ endpoint: env.BACKUP_DEST_ENDPOINT, accessKeyId: env.BACKUP_DEST_ACCESS_KEY_ID, secretAccessKey: env.BACKUP_DEST_SECRET_ACCESS_KEY, region: env.BACKUP_DEST_REGION || "us-east-1" });
  const src = criarCliente({ endpoint: env.BACKUP_S3_ENDPOINT, accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID, secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY, region: env.BACKUP_S3_REGION || "us-east-1" });
  if (modo === "backup") {
    const m = await copiar({ src, dst, destinoBucket: bucket, prefixo, log: (x) => console.log(`::warning::${x}`) });
    console.log(`bytes do Storage: ${m.resumo.copiados} copiado(s), ${m.resumo.ignorados} já presentes, ${m.resumo.versoes} versão(ões), ${m.resumo.falhas} falha(s), ${m.resumo.bytes} bytes; manifesto ${m.manifesto}`);
    const v = await verificar({ src, dst, destinoBucket: bucket, prefixo, manifesto: m.manifesto });
    console.log(`verificação: ${v.conferidos} conferidos, ${v.problemas.length} problema(s)`); for (const p of v.problemas.slice(0, 20)) console.log(`::error::${p}`);
    return m.resumo.falhas || v.problemas.length ? 1 : 0;
  }
  if (modo === "restaurar") { // reenvia os arquivos ao projeto RESTAURADO (RESTAURAR_S3_*); nunca à produção
    if (!env.RESTAURAR_S3_ENDPOINT || env.RESTAURAR_S3_ENDPOINT.includes("filsjhnfrpnqukedlkhf")) { console.log("::error::RESTAURAR_S3_ENDPOINT ausente ou do projeto de produção: recusado."); return 1; }
    const alvo = criarCliente({ endpoint: env.RESTAURAR_S3_ENDPOINT, accessKeyId: env.RESTAURAR_S3_ACCESS_KEY_ID, secretAccessKey: env.RESTAURAR_S3_SECRET_ACCESS_KEY, region: env.RESTAURAR_S3_REGION || "us-east-1" });
    const manifesto = process.argv[3] ?? await ultimoManifesto({ dst, destinoBucket: bucket, prefixo });
    if (!manifesto) { console.log("::error::nenhum manifesto no destino do backup"); return 1; }
    const r = await restaurar({ dst, destinoBucket: bucket, prefixo, alvo, manifesto, incluirVersoes: true, criarBuckets: false }); // os buckets já vieram do banco, com as regras deles
    console.log(`restauração dos arquivos: ${r.restaurados} reenviado(s), ${r.problemas.length} problema(s); manifesto ${manifesto}`); for (const p of r.problemas.slice(0, 20)) console.log(`::error::${p}`);
    return r.problemas.length ? 1 : 0;
  }
  console.log("modos: backup (copia e confere) | restaurar [manifesto]. Ver BACKUP_HORARIO_RPO.md"); return 2;
};
if (/(^|[\\/])storage_bytes\.mjs$/.test(process.argv[1] ?? "")) process.exit(await cli().catch((e) => { console.log(`::error::${String(e.message ?? e).slice(0, 300)}`); return 1; }));
