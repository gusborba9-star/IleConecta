// Baixa do destino a cópia COMPLETA mais nova (dump, esquema, complementos, manifestos e arquivos), AINDA CIFRADA, para um espelho em disco.
// Roda antes do corte de rede e nunca vê a chave privada. Log sem nomes (o repositório é público).
// Ambiente: BACKUP_DEST_ENDPOINT, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY (credencial SÓ DE LEITURA), BACKUP_DEST_REGION, BACKUP_RCLONE_REMOTE, BACKUP_ESPELHO_DIR
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve, sep } from "node:path";
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { criarCliente, destinoDeRemote } from "../storage_bytes.mjs";

/** Conjunto a baixar: o do manifesto mais novo do banco e o manifesto de arquivos da MESMA rodada (o primeiro gravado a partir dele). */
export function escolherConjunto(manifestos, manifestosDeArquivos) {
  const m = [...manifestos].sort().at(-1); if (!m) return null;
  const base = m.replace(/\.json$/, "");                                  // AAAA-MM-DD/HHMM
  const a = [...manifestosDeArquivos].sort().filter((x) => x.slice(0, base.length) >= base)[0] ?? null;
  return { base, arquivos: a };
}
export async function baixar({ s3, bucket, prefixo, dir }) {
  const pre = prefixo ? `${prefixo}/` : "", raiz = resolve(dir);
  const listar = async (p) => { const out = []; let t; do { const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: pre + p, ContinuationToken: t })); out.push(...(r.Contents ?? []).map((o) => o.Key.slice((pre + p).length))); t = r.IsTruncated ? r.NextContinuationToken : undefined; } while (t); return out; };
  let bytes = 0, n = 0;
  const pegar = async (rel) => {
    const alvo = resolve(raiz, rel); if (!alvo.startsWith(raiz + sep)) throw new Error("chave fora do espelho");
    const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: pre + rel })), partes = []; for await (const c of r.Body) partes.push(c);
    const b = Buffer.concat(partes); mkdirSync(dirname(alvo), { recursive: true }); writeFileSync(alvo, b); bytes += b.length; n++; return b;
  };
  const c = escolherConjunto(await listar("manifest/"), await listar("storage-manifest/"));
  if (!c) throw new Error("o destino não tem nenhuma cópia concluída");
  if (!c.arquivos) throw new Error("a cópia mais nova não tem o manifesto dos arquivos (rodada incompleta)");
  await pegar(`manifest/${c.base}.json`);
  for (const [k, ext] of [["db", "dump.age"], ["schema", "sql.age"], ["complementos", "sql.age"]]) await pegar(`${k}/${c.base}.${ext}`);
  const man = JSON.parse((await pegar(`storage-manifest/${c.arquivos}`)).toString("utf8"));
  if (!man.cifrado) throw new Error("os arquivos desta cópia não estão cifrados: recusado");
  for (const b of man.buckets) for (const o of b.objetos) {
    if (o.acao === "falha") throw new Error("a cópia mais nova registrou falha em arquivo");
    const corpo = await pegar(o.destino.slice(pre.length));
    if (o.destino_sha256 && createHash("sha256").update(corpo).digest("hex") !== o.destino_sha256) throw new Error("arquivo cifrado com hash diferente do manifesto");
    o.destino = o.destino.slice(pre.length);
  }
  // o espelho não tem prefixo: o manifesto local aponta para os caminhos do espelho
  writeFileSync(resolve(raiz, `storage-manifest/${c.arquivos}`), JSON.stringify(man));
  return { base: c.base, objetos: n, bytes };
}
/** A credencial da restauração não pode gravar no destino do backup: tenta e exige recusa. */
export async function soLeitura({ s3, bucket, prefixo }) {
  return await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `${prefixo ? prefixo + "/" : ""}sonda-de-permissao/${Date.now()}`, Body: Buffer.from("x") })).then(() => false, (e) => /AccessDenied|Forbidden|403/.test(`${e.name} ${e.message} ${e.$metadata?.httpStatusCode}`));
}
if (process.argv[1]?.endsWith("baixar_copia.mjs")) {
  const E = process.env;
  try {
    const { bucket, prefixo } = destinoDeRemote(E.BACKUP_RCLONE_REMOTE);
    const s3 = criarCliente({ endpoint: E.BACKUP_DEST_ENDPOINT, accessKeyId: E.BACKUP_DEST_ACCESS_KEY_ID, secretAccessKey: E.BACKUP_DEST_SECRET_ACCESS_KEY, region: E.BACKUP_DEST_REGION || "auto" });
    if (E.NUVEM_EXIGIR_SO_LEITURA === "true" && !(await soLeitura({ s3, bucket, prefixo }))) throw new Error("a credencial da restauração consegue gravar no backup: use uma só de leitura");
    const r = await baixar({ s3, bucket, prefixo, dir: E.BACKUP_ESPELHO_DIR });
    console.log("cópia cifrada baixada e conferida"); if (E.NUVEM_LOG_PUBLICO !== "true") console.log(JSON.stringify(r));
  } catch (e) { console.log(`::error::Download da cópia falhou: ${String(e.message ?? e).slice(0, 200)}`); process.exit(1); }
}
