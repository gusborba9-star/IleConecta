// Conferência dos segredos do P2 ANTES de abrir a janela do banco: nomes, formato, permissões de cada chave e proteção dos buckets no Backblaze B2, e alcance no Storage. Só leitura; NÃO conecta no banco e nunca imprime valor.
// Uso: conferir_segredos.mjs <backup|restauracao|chave>   (segredos por variável de ambiente)
// "chave" confere a chave privada do ensaio e a do CPF/CNPJ SEM rede, sem biblioteca de terceiros e sem credencial do destino; roda antes de instalar qualquer dependência.
import { spawnSync } from "node:child_process";
import { destinatarios } from "../destinatarios.mjs";
import { COPIA, EVIDENCIAS, conferirBalde, conferirChave, enderecoValido, entrar, explicar, venceEmDias } from "../b2.mjs";
const PROJETO = "filsjhnfrpnqukedlkhf";
const ALVO_DB = new RegExp(`^postgres(ql)?://backup_leitura\\.${PROJETO}:[^@/\\s]{20,}@[a-z0-9.-]+\\.pooler\\.supabase\\.com:5432/postgres(\\?[^\\s]*)?$`);
const FORMATO = {
  BACKUP_DB_URL: [(v) => ALVO_DB.test(v), `precisa ser o Session pooler (porta 5432) com o papel backup_leitura.${PROJETO}`],
  BACKUP_AGE_RECIPIENT: [(v) => destinatarios(v)?.length === 2 && new Set(destinatarios(v)).size === 2, "precisa ter as DUAS chaves públicas (age1…), a mestra e a do ensaio; nunca a privada"],
  BACKUP_DEST_ENDPOINT: [enderecoValido, "precisa ser https://s3.<região>.backblazeb2.com, sem barra nem nome de bucket no fim"],
  BACKUP_AGE_KEY: [(v) => /^AGE-SECRET-KEY-1[0-9A-Z]{50,}$/.test(v), "precisa ser a chave PRIVADA do ensaio (AGE-SECRET-KEY-1…), uma linha só"],
  ENSAIO_TAX_ID_KEY: [(v) => /^[0-9a-f]{64}$/.test(v), "precisa ter 64 letras e números, como está no cofre (tax_id_key)"],
};
export const NOMES = {
  backup: ["BACKUP_DB_URL", "BACKUP_AGE_RECIPIENT", "BACKUP_DEST_ENDPOINT", "BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_DEST_SECRET_ACCESS_KEY", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY", "EVIDENCIA_ACCESS_KEY_ID", "EVIDENCIA_SECRET_ACCESS_KEY"],
  restauracao: ["BACKUP_DEST_ENDPOINT", "BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_DEST_SECRET_ACCESS_KEY", "EVIDENCIA_ACCESS_KEY_ID", "EVIDENCIA_SECRET_ACCESS_KEY"],
  chave: ["BACKUP_AGE_KEY", "ENSAIO_TAX_ID_KEY"],
};
/** O bucket e a chave das evidências servem à vigia externa (fase contínua). Na primeira cópia e na restauração de prova são dispensáveis: os dois segredos podem faltar JUNTOS. */
export const semEvidencia = (E) => !E.EVIDENCIA_ACCESS_KEY_ID && !E.EVIDENCIA_SECRET_ACCESS_KEY;
/** Formato, sem rede. Devolve {nome, ok, motivo}; o motivo nunca contém o valor. */
export function conferirFormato(ambiente, E) {
  const r = NOMES[ambiente].filter((n) => !(n.startsWith("EVIDENCIA_") && semEvidencia(E))).map((nome) => {
    const v = E[nome] ?? "";
    if (!v) return { nome, ok: false, motivo: "não cadastrado" };
    if (v !== v.trim()) return { nome, ok: false, motivo: "tem espaço ou quebra de linha sobrando: apague e cole de novo" };
    if (/^(BACKUP_DEST|EVIDENCIA)_ACCESS_KEY_ID$/.test(nome) && /^[0-9a-f]{12}$/.test(v)) return { nome, ok: false, motivo: "é a chave MESTRA da conta: use uma chave criada só para isto" };
    const f = FORMATO[nome]; if (f) return f[0](v) ? { nome, ok: true } : { nome, ok: false, motivo: f[1] };
    return /\s/.test(v) ? { nome, ok: false, motivo: "tem espaço no meio" } : { nome, ok: true };
  });
  const iguais = (a, b, motivo) => { if (E[a] && E[a] === E[b]) r.push({ nome: `${a} × ${b}`, ok: false, motivo }); };
  iguais("BACKUP_DEST_ACCESS_KEY_ID", "EVIDENCIA_ACCESS_KEY_ID", "são a mesma chave: a do backup e a das evidências precisam ser diferentes");
  iguais("BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_S3_ACCESS_KEY_ID", "a chave do Supabase Storage e a do B2 são coisas diferentes");
  return r;
}
/** Permissões reais, lidas do próprio B2 (nada é tentado nem gravado). `sessao(cred)` abre a chave; `storage()` lista o Storage do Supabase (true, false ou nome do erro). */
export async function conferirAlcance(ambiente, { endpoint, sessao, storage, painel = false, evidencia = true }, agora = Date.now()) {
  const r = [], anota = (nome, p) => r.push(p.length ? { nome, ok: false, motivo: p.join("; ") } : { nome, ok: true });
  for (const [cred, papel, bucket, rotulo] of [["copia", ambiente === "backup" ? "copia" : "leitura", COPIA, ambiente === "backup" ? "chave do backup" : "chave da restauração"], ["evidencia", "evidencia", EVIDENCIAS, "chave das evidências"]]) {
    if (cred === "evidencia" && !evidencia) continue;
    let s; try { s = await sessao(cred); } catch (e) { anota(`${rotulo}: aceita pelo B2`, [explicar(e)]); continue; }
    anota(`${rotulo}: ${painel ? "só no bucket dela, sem poder sobre a conta" : "só o necessário e só no bucket dela"}`, conferirChave(papel, s, bucket, agora, { painel })); anota(`${rotulo}: endereço da mesma região`, s.s3 === endpoint ? [] : ["o endereço cadastrado é de outra região"]);
    const d = venceEmDias(s, agora); if (d !== null && d < 15) anota(`${rotulo}: validade`, [`vence em ${d} dia(s)`]);
    if (papel === "leitura") continue;   // essa chave não lê a configuração do bucket, de propósito; quem confere é o ambiente backup
    try { anota(`bucket ${papel === "copia" ? "do backup" : "das evidências"}: privado e protegido`, conferirBalde(papel, await s.balde(bucket))); } catch (e) { anota(`bucket ${papel === "copia" ? "do backup" : "das evidências"}: configuração`, [explicar(e)]); }
  }
  if (ambiente === "backup") { const x = await storage(); anota("chave S3 do Supabase lista o Storage", x === true ? [] : [typeof x === "string" ? `erro ${x}` : "recusada: gere outra em Storage, S3"]); }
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
    const { ListBucketsCommand } = await import("@aws-sdk/client-s3"), { criarCliente } = await import("../storage_bytes.mjs"), endpoint = E.BACKUP_DEST_ENDPOINT;
    const cred = { copia: [E.BACKUP_DEST_ACCESS_KEY_ID, E.BACKUP_DEST_SECRET_ACCESS_KEY], evidencia: [E.EVIDENCIA_ACCESS_KEY_ID, E.EVIDENCIA_SECRET_ACCESS_KEY] };
    r.push(...await conferirAlcance(ambiente, { endpoint, painel: E.BACKUP_CHAVE_DO_PAINEL === "true", evidencia: !semEvidencia(E), sessao: (c) => entrar({ endpoint, id: cred[c][0], segredo: cred[c][1] }), storage: async () => {
      const s3 = criarCliente({ endpoint: `https://${PROJETO}.supabase.co/storage/v1/s3`, accessKeyId: E.BACKUP_S3_ACCESS_KEY_ID, secretAccessKey: E.BACKUP_S3_SECRET_ACCESS_KEY, region: "us-east-1" });
      try { await s3.send(new ListBucketsCommand({})); return true; } catch (e) { return e?.$metadata?.httpStatusCode === 403 ? false : String(e?.name ?? "desconhecido").replace(/[^A-Za-z]/g, "").slice(0, 40); }
    } }));
    if (ambiente === "backup") console.log(`chaves públicas cadastradas terminam em: ${destinatarios(E.BACKUP_AGE_RECIPIENT).map(impressao).join(" e ")}`);
  } else console.log("O alcance no B2 e no Storage só é testado quando todos os formatos estiverem certos.");
  if (ambiente !== "chave" && semEvidencia(E)) console.log("sem bucket de evidências: serve para a primeira cópia e a restauração de prova; a cópia de hora em hora vai exigir");
  for (const x of r) console.log(x.ok ? `PASS ${x.nome}` : `::error::FAIL ${x.nome}: ${x.motivo}`);
  const n = r.filter((x) => !x.ok).length; console.log(n ? `${n} item(ns) a corrigir. Nada foi copiado e o banco não foi acessado.` : "Tudo certo. Nada foi copiado e o banco não foi acessado."); return n ? 1 : 0;
}
if (process.argv[1]?.endsWith("conferir_segredos.mjs")) process.exit(await cli(process.argv[2], process.env));
