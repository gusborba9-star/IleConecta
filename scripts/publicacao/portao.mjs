// Portão da publicação de Edge Functions pelo Environment protegido (workflow publicar-funcoes). Sem dependências; só leitura; nunca imprime token nem corpo de resposta.
//   portao.mjs ambiente            o Environment existe e está protegido? (roda ANTES de qualquer job que o use; não recebe o token do Supabase)
//   portao.mjs token               o token entra, lê as funções e NÃO alcança o que não precisa
//   portao.mjs antes|depois <fn>   anota a versão no ar e, depois de publicar, confere que ela subiu
// Por que o primeiro: um workflow que cita um Environment inexistente faz o GitHub CRIÁ-LO, sem aprovação e sem limite de branch. Aqui, ausente ou mal protegido = recusa.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
export const AMBIENTE = "supabase-producao", PROJETO = "filsjhnfrpnqukedlkhf";

/** Problemas de proteção; vazio = aprovação obrigatória e só a main. `ramos` = nomes liberados quando a regra é por nome. */
export function conferirAmbiente(env, ramos) {
  if (!env) return [`o Environment "${AMBIENTE}" não existe`];
  const p = [], r = env.protection_rules ?? [], b = env.deployment_branch_policy;
  if (!(r.find((x) => x.type === "required_reviewers")?.reviewers?.length > 0)) p.push("sem aprovação obrigatória");
  if (!b) p.push("aceita qualquer branch"); else if (b.custom_branch_policies !== true) p.push('a regra de branch precisa ser "Selected branches", só com a main');
  else if (!Array.isArray(ramos) || ramos.length !== 1 || ramos[0].name !== "main" || (ramos[0].type ?? "branch") !== "branch") p.push(`branches liberadas além da main ou nenhuma (${(ramos ?? []).length})`);
  if (env.can_admins_bypass === true) p.push("administrador pode pular a aprovação");
  return p;
}
/** O que o token NÃO pode alcançar: só o código HTTP é olhado. 401/403 = barrado. */
export const PROIBIDOS = [["chaves de API do projeto", `/v1/projects/${PROJETO}/api-keys`], ["segredos das funções", `/v1/projects/${PROJETO}/secrets`], ["configuração do Auth", `/v1/projects/${PROJETO}/config/auth`], ["configuração do banco", `/v1/projects/${PROJETO}/config/database/postgres`]];
export function conferirToken({ funcoes, alcances }) {
  const p = []; if (funcoes !== 200) p.push(funcoes === 401 ? "token recusado: vencido, apagado ou copiado errado" : `o token não lê as Edge Functions do projeto (HTTP ${funcoes})`);
  for (const [nome, s] of alcances) if (s >= 200 && s < 300) p.push(`o token alcança ${nome}: criar outro só com Edge Functions`); else if (s !== 401 && s !== 403) p.push(`não foi possível provar que o token não alcança ${nome} (HTTP ${s})`);
  return p;
}
/** A versão subiu e a função continua no ar, com o JWT como estava (elas autenticam por conta própria). */
export function conferirPublicacao(antes, depois) {
  const p = []; if (!depois) return ["a função não aparece no projeto"];
  if (depois.status !== "ACTIVE") p.push(`estado ${depois.status}`); if (depois.verify_jwt !== false) p.push("a verificação de JWT foi ligada: webhook e rotinas seriam recusados");
  if (antes && !(depois.version > antes.version)) p.push(`a versão não subiu (${antes.version} → ${depois.version})`); return p;
}

async function cli([modo, funcao], E, f = globalThis.fetch) {
  const fim = (p, bom) => { for (const x of p) console.log(`::error::${x}`); console.log(p.length ? "RECUSADO. Nada foi publicado por esta conferência." : bom); return p.length ? 1 : 0; };
  const pedir = async (url, token, extra = {}) => { const r = await f(url, { redirect: "error", signal: AbortSignal.timeout(20000), headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra } }); return r; };
  if (modo === "ambiente") {
    const base = `https://api.github.com/repos/${E.GITHUB_REPOSITORY}/environments/${AMBIENTE}`, gh = (u) => pedir(u, E.GITHUB_TOKEN, { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "portao" }), r = await gh(base);
    if (r.status === 404) return fim(conferirAmbiente(null)); if (!r.ok) return fim([`não foi possível ler o Environment (HTTP ${r.status}): na dúvida, não publica`]);
    const env = await r.json(); let ramos; if (env.deployment_branch_policy?.custom_branch_policies) { const x = await gh(`${base}/deployment-branch-policies`); if (!x.ok) return fim([`não foi possível ler as branches liberadas (HTTP ${x.status}): na dúvida, não publica`]); ramos = (await x.json()).branch_policies; }
    return fim(conferirAmbiente(env, ramos), "Environment protegido: aprovação obrigatória e só a main.");
  }
  const T = E.SUPABASE_ACCESS_TOKEN; if (!T) return fim(["SUPABASE_ACCESS_TOKEN não chegou: cadastrar no Environment, não no repositório"]);
  const sb = (c) => pedir(`https://api.supabase.com${c}`, T);
  if (modo === "token") {
    const l = await sb(`/v1/projects/${PROJETO}/functions`), alcances = []; for (const [n, c] of PROIBIDOS) { const r = await sb(c); await r.body?.cancel(); alcances.push([n, r.status]); }
    const p = conferirToken({ funcoes: l.status, alcances }); if (l.ok) for (const x of await l.json()) console.log(`${x.slug} v${x.version}`); return fim(p, "Token no mínimo necessário: lê as Edge Functions e nada além.");
  }
  if ((modo === "antes" || modo === "depois") && /^[a-z][a-z0-9-]+$/.test(funcao ?? "")) {
    const r = await sb(`/v1/projects/${PROJETO}/functions/${funcao}`); if (!r.ok && r.status !== 404) return fim([`não foi possível ler ${funcao} (HTTP ${r.status})`]);
    const x = r.ok ? await r.json() : null, d = x && { version: x.version, status: x.status, verify_jwt: x.verify_jwt }, arq = E.PORTAO_ARQUIVO ?? "/tmp/portao-antes.json"; if (modo === "antes") { writeFileSync(arq, JSON.stringify(d)); console.log(d ? `${funcao}: v${d.version} no ar` : `${funcao}: ainda não existe no projeto`); return 0; }
    if (!existsSync(arq)) return fim(["falta a versão anterior"]); const a = JSON.parse(readFileSync(arq, "utf8")); return fim(conferirPublicacao(a, d), `${funcao}: v${a?.version ?? "—"} → v${d?.version}`);
  }
  console.log("modos: ambiente | token | antes <função> | depois <função>"); return 2;
}
export { cli };
if (process.argv[1]?.endsWith("portao.mjs")) process.exit(await cli(process.argv.slice(2), process.env).catch((e) => { console.log(`::error::conferência interrompida (${String(e.name ?? "erro").slice(0, 40)}): na dúvida, não publica`); return 1; }));
