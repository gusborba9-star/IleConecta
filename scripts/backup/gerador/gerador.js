// Página de uso único, no navegador do celular: gera as chaves do backup SEM rede e SEM instalar nada. A política da página (default-src 'none') impede qualquer envio.
import { generateX25519Identity, identityToRecipient } from "age-encryption";
const te = new TextEncoder(), b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u)));
export async function verificador(senha, sal = crypto.getRandomValues(new Uint8Array(16)), it = 4096) {
  const s = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: it }, await crypto.subtle.importKey("raw", te.encode(senha), "PBKDF2", false, ["deriveBits"]), 256);
  const h = async (m) => crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", s, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), te.encode(m));
  return `SCRAM-SHA-256$${it}:${b64(sal)}$${b64(await crypto.subtle.digest("SHA-256", await h("Client Key")))}:${b64(await h("Server Key"))}`;
}
export async function chaves() { const mestra = await generateX25519Identity(), ensaio = await generateX25519Identity(); return { mestra, ensaio, publicas: `${await identityToRecipient(mestra)} ${await identityToRecipient(ensaio)}` }; }
export async function senhaDoPapel(host) {
  if (!/^aws-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host)) throw new Error("O endereço do Session pooler é algo como aws-0-us-east-1.pooler.supabase.com");
  const senha = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { url: `postgresql://backup_leitura.filsjhnfrpnqukedlkhf:${senha}@${host}:5432/postgres?sslmode=require`,
    sql: `grant pg_read_all_data to backup_leitura; alter role backup_leitura with nologin bypassrls connection limit 4 password '${await verificador(senha)}';` };
}
if (typeof document !== "undefined") {
  const $ = (i) => document.getElementById(i);
  const campo = (titulo, onde, valor, secreto) => {
    const d = document.createElement("section"), h = document.createElement("h3"), p = document.createElement("p"), t = document.createElement("textarea"), b = document.createElement("button");
    h.textContent = titulo; p.textContent = onde; t.readOnly = true; t.rows = 3; t.value = secreto ? "•••••••• (toque em Copiar)" : valor; b.textContent = "Copiar"; t.setAttribute("aria-label", titulo);
    b.onclick = async () => { try { await navigator.clipboard.writeText(valor); b.textContent = "Copiado"; } catch { t.value = valor; t.select(); b.textContent = "Segure o texto para copiar"; } }; d.append(h, p, t, b); return d;
  };
  $("gerar-chaves").onclick = async () => { const c = await chaves(); $("saida-chaves").replaceChildren(
    campo("Chave mestra (secreta)", "Só no seu gerenciador de senhas e numa cópia fora da internet. Nunca no GitHub. Sem ela, em último caso, o backup não abre.", c.mestra, true),
    campo("BACKUP_AGE_KEY (secreta)", "GitHub, ambiente restauracao.", c.ensaio, true),
    campo("BACKUP_AGE_RECIPIENT (pública)", "GitHub, ambiente backup. São as duas chaves públicas, numa linha só.", c.publicas, false)); $("gerar-chaves").disabled = true; };
  $("gerar-senha").onclick = async () => { try { const s = await senhaDoPapel($("host").value.trim()); $("saida-senha").replaceChildren(
    campo("BACKUP_DB_URL (secreta)", "GitHub, ambiente backup.", s.url, true),
    campo("Comando para o SQL Editor", "Não contém a senha e não liga o papel.", s.sql, false)); } catch (e) { $("saida-senha").textContent = e.message; } };
}
