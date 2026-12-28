// Aplica no bucket definitivo as 7 regras de limpeza que o código exige, com a própria chave do backup criada no painel: o proprietário não digita regra nenhuma no celular.
// Não cria bucket nem chave, não grava nem apaga arquivo. Bucket com regra diferente das nossas, sem trava, público ou com retenção padrão: para, sem alterar. Repetir não muda nada.
import { ARQUIVOS, CONJUNTO, COPIA, conferirBalde, conferirChave, entrar, explicar } from "../b2.mjs";
export const REGRAS = [...CONJUNTO, ...ARQUIVOS].map((fileNamePrefix) => ({ fileNamePrefix, daysFromHidingToDeleting: 7, daysFromUploadingToHiding: null }));
const chave = (l) => JSON.stringify([...l].map((r) => [r.fileNamePrefix, r.daysFromHidingToDeleting ?? null, r.daysFromUploadingToHiding ?? null]).sort());
export async function preparar(s, dizer = console.log) {
  const p = conferirChave("copia", s, COPIA, Date.now(), { painel: true }); if (p.length) throw new Error(`chave recusada: ${p.join("; ")}`);
  let b = await s.balde(COPIA); if (!b) throw new Error(`o bucket ${COPIA} não existe`); if (b.fileLockConfiguration?.value?.defaultRetention?.period) throw new Error("o bucket tem retenção padrão: precisa ficar sem");
  const semRegras = conferirBalde("copia", { ...b, lifecycleRules: REGRAS }); if (semRegras.length) throw new Error(`bucket ${COPIA}: ${semRegras.join("; ")}`);
  const atuais = b.lifecycleRules ?? []; if (chave(atuais) === chave(REGRAS)) { dizer("PASS as 7 regras de limpeza já estavam certas"); return false; }
  if (atuais.length) throw new Error("o bucket tem regras de limpeza que não são as nossas. Nada foi alterado");
  await s.regras(b, REGRAS); b = await s.balde(COPIA); const f = conferirBalde("copia", b); if (f.length || chave(b.lifecycleRules ?? []) !== chave(REGRAS)) throw new Error(`as regras não ficaram como pedido: ${f.join("; ")}`); dizer("PASS 7 regras de limpeza aplicadas e lidas de volta"); return true;
}
if (process.argv[1]?.endsWith("preparar_balde.mjs")) {
  const E = process.env, endpoint = E.BACKUP_DEST_ENDPOINT; try { if (!E.BACKUP_DEST_ACCESS_KEY_ID || !E.BACKUP_DEST_SECRET_ACCESS_KEY) throw new Error("faltam os segredos BACKUP_DEST_ACCESS_KEY_ID e BACKUP_DEST_SECRET_ACCESS_KEY"); await preparar(await entrar({ endpoint, id: E.BACKUP_DEST_ACCESS_KEY_ID.trim(), segredo: E.BACKUP_DEST_SECRET_ACCESS_KEY.trim() })); }
  catch (e) { console.log(`::error::PAROU: ${explicar(e)}`); process.exit(1); }
}
