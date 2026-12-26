// Portão da publicação de Edge Functions pelo Environment protegido (workflow publicar-funcoes). Sem dependências; só leitura; nunca imprime token nem corpo de resposta.
//   portao.mjs ambiente            o Environment existe e está protegido? (roda ANTES de qualquer job que o use; não recebe o token do Supabase)
//   portao.mjs aprovacao           quem aprovou ESTA execução foi o revisor autorizado? (pega aprovação pulada por administrador)
//   portao.mjs token               o token lê as funções e é barrado nas demais permissões que dá para testar só lendo; diz o que ficou sem prova
//   portao.mjs antes|depois <fn>   anota a versão no ar e, depois de publicar, confere que ela subiu
// Por que o primeiro: um workflow que cita um Environment inexistente faz o GitHub CRIÁ-LO, sem aprovação e sem limite de branch. Aqui, ausente ou mal protegido = recusa.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
export const AMBIENTE = "supabase-producao", PROJETO = "filsjhnfrpnqukedlkhf";
/** Único revisor aceito. O número da conta não muda nem é reaproveitado; o nome de usuário pode mudar de dono. */
export const REVISOR = { id: 242320409, login: "gusborba9-star" };
const ehRevisor = (u) => u?.id === REVISOR.id && u?.login === REVISOR.login && u?.type === "User";

/** Problemas de proteção; vazio = aprovação só do revisor autorizado e só a main. `ramos` = nomes liberados quando a regra é por nome. */
export function conferirAmbiente(env, ramos) {
  if (!env) return [`o Environment "${AMBIENTE}" não existe`];
  const p = [], r = env.protection_rules ?? [], b = env.deployment_branch_policy;
  const revisores = r.filter((x) => x.type === "required_reviewers").flatMap((x) => x.reviewers ?? []);
  if (!revisores.length) p.push("sem aprovação obrigatória");
  else if (!revisores.some((x) => x.type === "User" && ehRevisor(x.reviewer))) p.push("o revisor cadastrado não é o autorizado");
  else if (revisores.length > 1) p.push("há outro revisor além do autorizado: no GitHub basta a aprovação de um");   // times também contam
  if (revisores.length && r.some((x) => x.prevent_self_review === true)) p.push('"Prevent self-review" ligado: o único revisor não conseguiria aprovar o que ele mesmo dispara');
  if (!b) p.push("aceita qualquer branch"); else if (b.custom_branch_policies !== true) p.push('a regra de branch precisa ser "Selected branches", só com a main');
  else if (!Array.isArray(ramos) || ramos.length !== 1 || ramos[0].name !== "main" || (ramos[0].type ?? "branch") !== "branch") p.push(`branches liberadas além da main ou nenhuma (${(ramos ?? []).length})`);
  if (env.can_admins_bypass === true) p.push("administrador pode pular a aprovação");
  return p;
}
/** Histórico de aprovação da execução. Sem registro = a regra foi pulada. Repetição de execução é recusada: herdaria a aprovação antiga. */
export function conferirAprovacao(historico, tentativa) {
  if (String(tentativa) !== "1") return ["execução repetida: disparar uma nova, com aprovação própria"];
  const l = (Array.isArray(historico) ? historico : []).filter((x) => x.environments?.some((e) => e.name === AMBIENTE));
  if (!l.length) return ["não há aprovação registrada nesta execução: a regra pode ter sido pulada"];
  return l.every((x) => x.state === "approved" && ehRevisor(x.user)) ? [] : ["a aprovação não é do revisor autorizado"];
}

// ---- privilégios do token ----
// A API não informa as permissões de um token. O que se prova é: em cada leitura abaixo, que depende de UMA permissão a mais, o token foi barrado por falta DELA.
// Nomes e endereços: especificação oficial da Management API (cópia resumida em tests/dados/supabase_permissoes.json; o teste acusa permissão sem destino).
const P = `/v1/projects/${PROJETO}`;
export const NECESSARIAS = ["edge_functions_read", "edge_functions_write"];
/** Sem prova de recusa nestas, não publica: segredos, contas, dados, administração e o resto da conta. */
export const CRITICAS = [["api_gateway_keys_read", `${P}/api-keys/legacy`], ["edge_functions_secrets_read", `${P}/secrets`], ["auth_config_read", `${P}/config/auth`], ["auth_signing_keys_read", `${P}/config/auth/signing-keys`], ["database_read", `${P}/types/typescript`], ["database_migrations_read", `${P}/database/migrations`], ["database_config_read", `${P}/config/database/postgres`], ["database_pooling_config_read", `${P}/config/database/pooler`], ["database_jit_read", `${P}/database/jit`], ["database_jit_write", `${P}/database/jit/list`], ["data_api_config_read", `${P}/postgrest`], ["backups_read", `${P}/database/backups`], ["storage_read", `${P}/storage/buckets`], ["storage_config_read", `${P}/config/storage`], ["project_admin_read", P], ["project_admin_write", `${P}/pgsodium`], ["analytics_logs_read", `${P}/analytics/endpoints/logs`], ["projects_read", "/v1/projects"], ["organizations_read", "/v1/organizations"]];
/** Se alcançar, recusa; se não der para concluir, avisa e segue. */
export const DEMAIS = [["action_runs_read", `${P}/actions`], ["advisors_read", `${P}/advisors/security`], ["analytics_usage_read", `${P}/analytics/endpoints/usage.api-counts`], ["branching_development_read", `${P}/branches`], ["branching_production_read", `${P}/branches`], ["custom_domain_read", `${P}/custom-hostname`], ["database_network_restrictions_read", `${P}/network-restrictions`], ["database_readonly_config_read", `${P}/readonly`], ["database_ssl_config_read", `${P}/ssl-enforcement`], ["infra_add_ons_read", `${P}/billing/addons`], ["infra_disk_config_read", `${P}/config/disk`], ["realtime_config_read", `${P}/config/realtime`], ["snippets_read", "/v1/snippets"], ["vanity_subdomain_read", `${P}/vanity-subdomain`]];
/** Nenhuma leitura neste projeto prova estas; testar exigiria escrever ou conhecer a organização. Conferência é visual, na tela do token. */
export const SEM_PROVA = ["action_runs_write", "api_gateway_keys_secret_read", "api_gateway_keys_write", "auth_config_write", "auth_signing_keys_write", "backups_write", "branching_development_create", "branching_development_delete", "branching_development_write", "branching_production_create", "branching_production_delete", "branching_production_write", "custom_domain_write", "data_api_config_secret_read", "data_api_config_write", "database_config_write", "database_migrations_write", "database_network_bans_read", "database_network_bans_write", "database_network_restrictions_write", "database_pooling_config_write", "database_readonly_config_write", "database_ssl_config_write", "database_webhooks_config_write", "database_write", "edge_functions_secrets_write", "infra_add_ons_write", "infra_disk_config_write", "infra_read_replicas_write", "members_read", "organization_admin_read", "organization_admin_write", "organization_projects_create", "organization_projects_read", "organizations_create", "realtime_config_write", "storage_config_write", "vanity_subdomain_write"];
const plano = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "_");
/** 'alcança' | 'barrado' | motivo de não ter concluído. 403 só vale com a permissão testada entre as que faltam: também se recebe 403 por plano, papel ou bloqueio. */
export function julgar(permissao, status, faltam) {
  if (status >= 200 && status < 300) return "alcança";
  if (status !== 403) return `HTTP ${status}`;
  return Array.isArray(faltam) && faltam.map(plano).includes(permissao) ? "barrado" : "403 sem dizer que falta esta permissão";
}
/** `resultados` = [[permissão, veredito]]. Devolve o que reprova, o que só avisa e a frase exata do que foi provado. */
export function conferirToken({ funcoes, resultados }) {
  const criticas = CRITICAS.map(([n]) => n), todas = [...criticas, ...DEMAIS.map(([n]) => n)], v = new Map(resultados), erros = [], avisos = [];
  if (funcoes !== 200) erros.push(funcoes === 401 ? "token recusado: vencido, apagado ou copiado errado" : `o token não lê as Edge Functions do projeto (HTTP ${funcoes})`);
  for (const n of todas) { const x = v.get(n) ?? "não testado"; if (x === "alcança") erros.push(`permissão a mais: ${n}`); else if (x !== "barrado") (criticas.includes(n) ? erros : avisos).push(`sem prova de que falta ${n} (${x})`); }
  const barradas = todas.filter((n) => v.get(n) === "barrado").length;
  return { erros, avisos, resumo: `O token lê as Edge Functions e foi barrado em ${barradas} de ${todas.length} permissões testadas por leitura. NÃO testadas: ${SEM_PROVA.length} permissões, quase todas de escrita, e a de publicar funções, que só a publicação prova. Isto não comprova privilégio mínimo: conferir a lista na tela do token.` };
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
    return fim(conferirAmbiente(env, ramos), `Environment protegido: aprovação só de ${REVISOR.login} (conta ${REVISOR.id}) e só a main.${env.can_admins_bypass === false ? "" : " O GitHub não informou se administrador pode pular a aprovação; a conferência depois da aprovação cobre isso."}`);
  }
  if (modo === "aprovacao") {
    const r = await pedir(`https://api.github.com/repos/${E.GITHUB_REPOSITORY}/actions/runs/${E.GITHUB_RUN_ID}/approvals`, E.GITHUB_TOKEN, { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "portao" }); if (!r.ok) return fim([`não foi possível ler quem aprovou (HTTP ${r.status}): na dúvida, não publica`]);
    return fim(conferirAprovacao(await r.json(), E.GITHUB_RUN_ATTEMPT), `Aprovado por ${REVISOR.login} (conta ${REVISOR.id}).`);
  }
  const T = E.SUPABASE_ACCESS_TOKEN; if (!T) return fim(["SUPABASE_ACCESS_TOKEN não chegou: cadastrar no Environment, não no repositório"]);
  const sb = (c) => pedir(`https://api.supabase.com${c}`, T);
  if (modo === "token") {
    const l = await sb(`${P}/functions`), resultados = [];
    if (l.ok) for (const [n, c] of [...CRITICAS, ...DEMAIS]) { const r = await sb(c).catch(() => null); let faltam; if (r?.status === 403) faltam = (await r.json().catch(() => null))?.missing_permissions; else await r?.body?.cancel(); resultados.push([n, r ? julgar(n, r.status, faltam) : "sem resposta"]); }   // o conteúdo de uma leitura aceita é descartado sem ser lido
    const x = l.ok ? conferirToken({ funcoes: l.status, resultados }) : { ...conferirToken({ funcoes: l.status, resultados: [...CRITICAS, ...DEMAIS].map(([n]) => [n, "barrado"]) }), avisos: [], resumo: "" }; if (l.ok) for (const y of await l.json()) console.log(`${y.slug} v${y.version}`);
    for (const a of x.avisos) console.log(`::warning::${a}`); if (x.resumo) console.log(x.resumo); return fim(x.erros, "Conferência do token concluída, com o alcance dito acima.");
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
