// Baixa do destino o CONJUNTO selado mais novo (dump, esquema, complementos, lista e arquivos da mesma execução: ../conjunto.mjs), AINDA CIFRADO, para um espelho em disco.
// Roda antes do corte de rede e nunca vê a chave privada. Log sem nomes (o repositório é público).
// No B2 tudo é baixado pela VERSÃO: esconder ou gravar por cima (o que a chave de gravação consegue fazer) não muda o que se restaura. Conjunto com data futura é recusado.
// Ambiente: BACKUP_DEST_ENDPOINT, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY (credencial SÓ DE LEITURA), BACKUP_RCLONE_REMOTE, BACKUP_ESPELHO_DIR
//           BACKUP_CONJUNTO (opcional: restaurar uma execução anterior, AAAA-MM-DD/HHMMSS-<16>), BACKUP_SELO_SAIDA (opcional: identificação do selo, para comparar com a evidência gravada na hora da cópia)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { listarVersoes } from "../storage_bytes.mjs";
import { explicar, originais } from "../b2.mjs";
import { EXECUCAO, FOLGA_RELOGIO, conferirArquivos, conferirSelo, escolher, execucaoDe, nomeDoSelo, quandoDe, sha256 } from "../conjunto.mjs";

/** Baixa UM conjunto selado. Todos os nomes vêm do selo e todo hash é conferido antes de gravar; nada é procurado por horário. */
export async function baixar({ s3, bucket, prefixo, dir, versoes = false, conjunto = null, agora = new Date() }) {
  const pre = prefixo ? `${prefixo}/` : "", raiz = resolve(dir);
  const versaoDe = new Map(), guardada = async (p) => { const m = originais(await listarVersoes(s3, bucket, pre + p)); for (const [k, v] of m) versaoDe.set(k.slice(pre.length), v.versao); return [...m.keys()].map((k) => k.slice(pre.length)); };
  const listar = async (p) => { if (versoes) return guardada(p); const out = []; let t; do { const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: pre + p, ContinuationToken: t })); out.push(...(r.Contents ?? []).map((o) => o.Key.slice(pre.length))); t = r.IsTruncated ? r.NextContinuationToken : undefined; } while (t); return out; };
  let bytes = 0, n = 0;
  const pegar = async (rel, hash, versao) => {
    if (versoes && !versao) throw new Error(`conjunto recusado: ${rel.split("/")[0]} sem a versão anotada no selo`);
    const alvo = resolve(raiz, rel); if (!alvo.startsWith(raiz + sep)) throw new Error("chave fora do espelho");
    const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: pre + rel, VersionId: versao })), partes = []; for await (const c of r.Body) partes.push(c);
    const b = Buffer.concat(partes); if (hash && sha256(b) !== hash) throw new Error(`conjunto recusado: ${rel.split("/")[0]} não é o que foi selado`);
    mkdirSync(dirname(alvo), { recursive: true }); writeFileSync(alvo, b); bytes += b.length; n++; return b;
  };
  const todosOsSelos = await listar("manifest/"), futuro = (p) => quandoDe(execucaoDe(p) ?? "") > agora.getTime() + FOLGA_RELOGIO, selos = todosOsSelos.filter((p) => !futuro(p));
  if (conjunto && (!EXECUCAO.test(conjunto) || !selos.includes(nomeDoSelo(conjunto)))) throw new Error("o conjunto pedido não existe ou não foi selado");
  const { execucao, incompletasMaisNovas } = escolher(conjunto ? [nomeDoSelo(conjunto)] : selos, (await Promise.all(["db/", "schema/", "complementos/", "storage-manifest/"].map(listar))).flat());
  if (!execucao) throw new Error("o destino não tem nenhum conjunto completo");
  const selo = conferirSelo(JSON.parse((await pegar(nomeDoSelo(execucao), null, versaoDe.get(nomeDoSelo(execucao)))).toString("utf8")), execucao);
  if (versoes && selo.travado !== true) throw new Error("conjunto recusado: gravado sem trava");
  if (selo.prefixo !== (prefixo ?? "")) throw new Error("conjunto recusado: gravado para outro destino");
  for (const p of Object.values(selo.partes)) await pegar(p.nome, p.cifrado_sha256, p.versao_id);
  const lista = conferirArquivos(await pegar(selo.arquivos.nome, selo.arquivos.sha256, selo.arquivos.versao_id), selo);
  for (const b of lista.buckets) for (const o of b.objetos) { if (!o.destino.startsWith(pre)) throw new Error("conjunto recusado: arquivo fora do destino"); await pegar(o.destino.slice(pre.length), o.destino_sha256, o.destino_versao); }
  return { execucao, incompletasMaisNovas, comDataFutura: todosOsSelos.length - selos.length, selo_sha256: sha256(readFileSync(resolve(raiz, nomeDoSelo(execucao)))), objetos: n, bytes };
}
if (process.argv[1]?.endsWith("baixar_copia.mjs")) {
  const E = process.env;
  try {
    // a chave da restauração é conferida pela lista de permissões dela, não por uma tentativa de gravar: um 403 de limite diário passaria por "só leitura"
    const { abrirDestino } = await import("../destino.mjs"), { s3, bucket, prefixo } = await abrirDestino(E, { papel: "leitura" });
    const r = await baixar({ s3, bucket, prefixo, dir: E.BACKUP_ESPELHO_DIR, versoes: true, conjunto: E.BACKUP_CONJUNTO || null });
    if (E.BACKUP_SELO_SAIDA) writeFileSync(E.BACKUP_SELO_SAIDA, JSON.stringify({ execucao: r.execucao, sha256: r.selo_sha256 }));
    console.log("conjunto cifrado baixado: uma só execução, hashes iguais aos do selo"); if (r.incompletasMaisNovas) console.log("::warning::há execução mais nova SEM selo (incompleta ou em andamento): ignorada"); if (r.comDataFutura) console.log("::error::há conjunto com data futura no destino: ignorado; não foi este backup que gravou"); if (E.NUVEM_LOG_PUBLICO !== "true") console.log(JSON.stringify(r));
  } catch (e) { console.log(`::error::Download da cópia falhou: ${explicar(e)}`); process.exit(1); }
}
