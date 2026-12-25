// Baixa do destino o CONJUNTO selado mais novo (dump, esquema, complementos, lista e arquivos da mesma execução: ../conjunto.mjs), AINDA CIFRADO, para um espelho em disco.
// Roda antes do corte de rede e nunca vê a chave privada. Log sem nomes (o repositório é público).
// Ambiente: BACKUP_DEST_ENDPOINT, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY (credencial SÓ DE LEITURA), BACKUP_DEST_REGION, BACKUP_RCLONE_REMOTE, BACKUP_ESPELHO_DIR
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { criarCliente, destinoDeRemote } from "../storage_bytes.mjs";
import { conferirArquivos, conferirSelo, escolher, nomeDoSelo, sha256 } from "../conjunto.mjs";

/** Baixa UM conjunto selado. Todos os nomes vêm do selo e todo hash é conferido antes de gravar; nada é procurado por horário. */
export async function baixar({ s3, bucket, prefixo, dir }) {
  const pre = prefixo ? `${prefixo}/` : "", raiz = resolve(dir);
  const listar = async (p) => { const out = []; let t; do { const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: pre + p, ContinuationToken: t })); out.push(...(r.Contents ?? []).map((o) => o.Key.slice(pre.length))); t = r.IsTruncated ? r.NextContinuationToken : undefined; } while (t); return out; };
  let bytes = 0, n = 0;
  const pegar = async (rel, hash) => {
    const alvo = resolve(raiz, rel); if (!alvo.startsWith(raiz + sep)) throw new Error("chave fora do espelho");
    const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: pre + rel })), partes = []; for await (const c of r.Body) partes.push(c);
    const b = Buffer.concat(partes); if (hash && sha256(b) !== hash) throw new Error(`conjunto recusado: ${rel.split("/")[0]} não é o que foi selado`);
    mkdirSync(dirname(alvo), { recursive: true }); writeFileSync(alvo, b); bytes += b.length; n++; return b;
  };
  const { execucao, incompletasMaisNovas } = escolher(await listar("manifest/"), (await Promise.all(["db/", "schema/", "complementos/", "storage-manifest/"].map(listar))).flat());
  if (!execucao) throw new Error("o destino não tem nenhum conjunto completo");
  const selo = conferirSelo(JSON.parse((await pegar(nomeDoSelo(execucao))).toString("utf8")), execucao);
  if (selo.prefixo !== (prefixo ?? "")) throw new Error("conjunto recusado: gravado para outro destino");
  for (const p of Object.values(selo.partes)) await pegar(p.nome, p.cifrado_sha256);
  const lista = conferirArquivos(await pegar(selo.arquivos.nome, selo.arquivos.sha256), selo);
  for (const b of lista.buckets) for (const o of b.objetos) { if (!o.destino.startsWith(pre)) throw new Error("conjunto recusado: arquivo fora do destino"); await pegar(o.destino.slice(pre.length), o.destino_sha256); }
  return { execucao, incompletasMaisNovas, objetos: n, bytes };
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
    console.log("conjunto cifrado baixado: uma só execução, hashes iguais aos do selo"); if (r.incompletasMaisNovas) console.log("::warning::há execução mais nova SEM selo (incompleta ou em andamento): ignorada"); if (E.NUVEM_LOG_PUBLICO !== "true") console.log(JSON.stringify(r));
  } catch (e) { console.log(`::error::Download da cópia falhou: ${String(e.message ?? e).slice(0, 200)}`); process.exit(1); }
}
