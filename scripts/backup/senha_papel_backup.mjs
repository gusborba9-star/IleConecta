// Biblioteca do verificador SCRAM, usada no CI (o proprietário usa a página scripts/backup/gerador, no navegador do celular). Gera uma senha forte para o papel backup_leitura e o ALTER ROLE com o verificador SCRAM (a senha em si nunca vai ao banco nem ao log).
import { randomBytes, pbkdf2Sync, createHmac, createHash } from "node:crypto";
export function verificador(senha, sal = randomBytes(16), it = 4096) {
  const s = pbkdf2Sync(senha, sal, it, 32, "sha256"), h = (k, m) => createHmac("sha256", k).update(m).digest();
  return `SCRAM-SHA-256$${it}:${sal.toString("base64")}$${createHash("sha256").update(h(s, "Client Key")).digest("base64")}:${h(s, "Server Key").toString("base64")}`;
}
/** Liga o papel (também depois de suspenso) com senha nova. */
export const sqlLigar = (senha) => `grant pg_read_all_data to backup_leitura; alter role backup_leitura with login bypassrls connection limit 4 password '${verificador(senha)}';`;
/** Troca a senha SEM ligar o papel: o login só existe dentro de uma janela (supabase/ops/backup_janela.sql). */
export const sqlArmar = (senha) => `grant pg_read_all_data to backup_leitura; alter role backup_leitura with nologin bypassrls connection limit 4 password '${verificador(senha)}';`;
if (process.argv[1]?.endsWith("senha_papel_backup.mjs")) {
  const senha = randomBytes(32).toString("base64url");
  console.log(`1) Rode no SQL Editor do Supabase (não contém a senha):\n${sqlLigar(senha)}\n\n2) Guarde no gerenciador de senhas e use SÓ dentro do segredo BACKUP_DB_URL:\n${senha}\n\n3) BACKUP_DB_URL = postgresql://backup_leitura.REF-DO-PROJETO:SENHA@HOST-DO-SESSION-POOLER:5432/postgres?sslmode=require`);
}
