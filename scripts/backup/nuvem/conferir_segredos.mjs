// Conferência dos segredos do P2 ANTES de abrir a janela do banco: nomes, formato e alcance no R2 e no Storage. Só leitura; NÃO conecta no banco e nunca imprime valor.
// Uso: conferir_segredos.mjs <backup|restauracao|chave>   (segredos por variável de ambiente)
// "chave" confere a chave privada do ensaio e a do CPF/CNPJ SEM rede, sem biblioteca de terceiros e sem credencial do R2; roda antes de instalar qualquer dependência.
import { spawnSync } from "node:child_process";
import { destinatarios } from "../destinatarios.mjs";
const PROJETO = "filsjhnfrpnqukedlkhf", COPIA = "ileconecta-backup", EVID = "ileconecta-evidencias";
const ALVO_DB = new RegExp(`^postgres(ql)?://backup_leitura\\.${PROJETO}:[^@/\\s]{20,}@[a-z0-9.-]+\\.pooler\\.supabase\\.com:5432/postgres(\\?[^\\s]*)?$`);
const FORMATO = {
  BACKUP_DB_URL: [(v) => ALVO_DB.test(v), `precisa ser o Session pooler (porta 5432) com o papel backup_leitura.${PROJETO}`],
  BACKUP_AGE_RECIPIENT: [(v) => destinatarios(v)?.length === 2 && new Set(destinatarios(v)).size === 2, "precisa ter as DUAS chaves públicas (age1…), a mestra e a do ensaio; nunca a privada"],
  BACKUP_DEST_ENDPOINT: [(v) => /^https:\/\/[0-9a-f]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(v), "precisa ser https://<conta>.r2.cloudflarestorage.com, sem barra nem nome de bucket no fim"],
  BACKUP_AGE_KEY: [(v) => /^AGE-SECRET-KEY-1[0-9A-Z]{50,}$/.test(v), "precisa ser a chave PRIVADA do ensaio (AGE-SECRET-KEY-1…), uma linha só"],
  ENSAIO_TAX_ID_KEY: [(v) => /^[0-9a-f]{64}$/.test(v), "precisa ter 64 letras e números, como está no cofre (tax_id_key)"],
};
export const NOMES = {
  backup: ["BACKUP_DB_URL", "BACKUP_AGE_RECIPIENT", "BACKUP_DEST_ENDPOINT", "BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_DEST_SECRET_ACCESS_KEY", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY", "EVIDENCIA_ACCESS_KEY_ID", "EVIDENCIA_SECRET_ACCESS_KEY"],
  restauracao: ["BACKUP_DEST_ENDPOINT", "BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_DEST_SECRET_ACCESS_KEY", "EVIDENCIA_ACCESS_KEY_ID", "EVIDENCIA_SECRET_ACCESS_KEY"],
  chave: ["BACKUP_AGE_KEY", "ENSAIO_TAX_ID_KEY"],
};
/** Formato, sem rede. Devolve {nome, ok, motivo}; o motivo nunca contém o valor. */
export function conferirFormato(ambiente, E) {
  const r = NOMES[ambiente].map((nome) => {
    const v = E[nome] ?? "";
    if (!v) return { nome, ok: false, motivo: "não cadastrado" };
    if (v !== v.trim()) return { nome, ok: false, motivo: "tem espaço ou quebra de linha sobrando: apague e cole de novo" };
    const f = FORMATO[nome]; if (f) return f[0](v) ? { nome, ok: true } : { nome, ok: false, motivo: f[1] };
    return /\s/.test(v) ? { nome, ok: false, motivo: "tem espaço no meio" } : { nome, ok: true };
  });
  const iguais = (a, b, motivo) => { if (E[a] && E[a] === E[b]) r.push({ nome: `${a} × ${b}`, ok: false, motivo }); };
  iguais("BACKUP_DEST_ACCESS_KEY_ID", "EVIDENCIA_ACCESS_KEY_ID", "são o mesmo token: o do backup e o das evidências precisam ser diferentes");
  iguais("BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_S3_ACCESS_KEY_ID", "a chave do Supabase Storage e a do R2 são coisas diferentes");
  return r;
}
/** Alcance real, só com listagem. `alcanca(credencial, bucket)` devolve true, false (recusado) ou o nome do erro. */
export async function conferirAlcance(ambiente, alcanca) {
  const r = [], t = async (nome, cred, bucket, esperado, motivo) => { const x = await alcanca(cred, bucket); r.push(x === esperado ? { nome, ok: true } : { nome, ok: false, motivo: typeof x === "string" ? `erro ${x}` : motivo }); };
  await t("token do backup enxerga o bucket do backup", "copia", COPIA, true, "recusado: confira o token e o nome do bucket");
  await t("token do backup NÃO enxerga as evidências", "copia", EVID, false, "enxerga: restrinja o token só ao bucket do backup");
  await t("token das evidências enxerga o bucket das evidências", "evidencia", EVID, true, "recusado: confira o token e o nome do bucket");
  await t("token das evidências NÃO enxerga o backup", "evidencia", COPIA, false, "enxerga: restrinja o token só ao bucket das evidências");
  if (ambiente === "backup") await t("chave S3 do Supabase lista o Storage", "storage", null, true, "recusada: gere outra em Storage, S3");
  return r;
}
const impressao = (pub) => `…${pub.slice(-6)}`;
async function cli(ambiente, E) {
  if (!NOMES[ambiente]) { console.log("uso: conferir_segredos.mjs <backup|restauracao|chave>"); return 2; }
  const r = conferirFormato(ambiente, E);
  if (ambiente === "chave") {
    // o final da chave PÚBLICA permite conferir a olho que os dois ambientes usam o mesmo par
    if (r[0].ok) { const k = spawnSync("age-keygen", ["-y"], { input: `${E.BACKUP_AGE_KEY}\n`, encoding: "utf8", env: { PATH: E.PATH } }), p = String(k.stdout ?? "").trim(), ok = k.status === 0 && Boolean(destinatarios(p)); r.push({ nome: "chave do ensaio abre no age", ok, motivo: "o age recusou a chave" }); if (ok) console.log(`a pública desta chave termina em ${impressao(p)}: precisa ser uma das duas mostradas no ambiente backup`); }
  } else if (r.every((x) => x.ok)) {
    const { ListBucketsCommand, ListObjectsV2Command } = await import("@aws-sdk/client-s3"), { criarCliente } = await import("../storage_bytes.mjs");
    const cred = { copia: [E.BACKUP_DEST_ENDPOINT, E.BACKUP_DEST_ACCESS_KEY_ID, E.BACKUP_DEST_SECRET_ACCESS_KEY, "auto"], evidencia: [E.BACKUP_DEST_ENDPOINT, E.EVIDENCIA_ACCESS_KEY_ID, E.EVIDENCIA_SECRET_ACCESS_KEY, "auto"], storage: [`https://${PROJETO}.supabase.co/storage/v1/s3`, E.BACKUP_S3_ACCESS_KEY_ID, E.BACKUP_S3_SECRET_ACCESS_KEY, "us-east-1"] };
    r.push(...await conferirAlcance(ambiente, async (c, Bucket) => {
      const [endpoint, accessKeyId, secretAccessKey, region] = cred[c], s3 = criarCliente({ endpoint, accessKeyId, secretAccessKey, region });
      try { await s3.send(Bucket ? new ListObjectsV2Command({ Bucket, MaxKeys: 1 }) : new ListBucketsCommand({})); return true; }
      catch (e) { return e?.$metadata?.httpStatusCode === 403 ? false : String(e?.name ?? "desconhecido").replace(/[^A-Za-z]/g, "").slice(0, 40); }
    }));
    if (ambiente === "backup") console.log(`chaves públicas cadastradas terminam em: ${destinatarios(E.BACKUP_AGE_RECIPIENT).map(impressao).join(" e ")}`);
  } else console.log("O alcance no R2 e no Storage só é testado quando todos os formatos estiverem certos.");
  for (const x of r) console.log(x.ok ? `PASS ${x.nome}` : `::error::FAIL ${x.nome}: ${x.motivo}`);
  const n = r.filter((x) => !x.ok).length; console.log(n ? `${n} item(ns) a corrigir. Nada foi copiado e o banco não foi acessado.` : "Tudo certo. Nada foi copiado e o banco não foi acessado."); return n ? 1 : 0;
}
if (process.argv[1]?.endsWith("conferir_segredos.mjs")) process.exit(await cli(process.argv[2], process.env));
