// Conversa com a bancada das jornadas (tests/jornadas/pilha.mjs) sem navegador: controle, banco, API e cadastro de pessoas. Usado pelos ensaios financeiros.
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";
const API = "http://127.0.0.1:24331", T = Date.now().toString(36);
export const ctl = async (a, corpo = {}) => { const r = await fetch(`${API}/ctl/${a}`, { method: "POST", body: JSON.stringify(corpo) }), j = await r.json(); if (!r.ok) throw new Error(`ctl ${a}: ${JSON.stringify(j)}`.slice(0, 500)); return j; };
export const sql = (q, p = []) => ctl("sql", { sql: q, p });
export const um = async (q, p) => (await sql(q, p))[0];
export const http = async (c, tk, corpo) => { const r = await fetch(`${API}${c}`, { method: "POST", headers: { "content-type": "application/json", ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(corpo) }); return { s: r.status, j: await r.json().catch(() => null) }; };
export const rpc = async (p, nome, args) => { const r = await http(`/rest/v1/rpc/${nome}`, p.tk, args); if (r.s >= 300) throw new Error(`${nome}: ${JSON.stringify(r.j)}`); return r.j; };
/** Cadastra pelo login de verdade, com os termos aceitos. */
export async function pessoa(nome, tipo) {
  const email = `${nome.split(" ")[0].toLowerCase()}.${T}@example.com`, r = await http("/auth/v1/signup", null, { email, password: "Senha-Forte-2026!", data: { account_type: tipo, display_name: `${nome} ${T}`, city: "Natal", state: "RN", category: tipo === "casa" ? "Candomblé" : "" } });
  if (!r.j?.access_token) throw new Error(`cadastro de ${nome}: ${r.s}`); const id = r.j.user.id;
  for (const k of tipo === "casa" ? ["termos_casa"] : ["termos_cliente", "dados_sensiveis"]) await sql("insert into legal_consents(user_id, doc_key, doc_version) values ($1,$2,$3)", [id, k, LEGAL_VERSION]);
  return { id, email, tk: r.j.access_token, nome };
}
