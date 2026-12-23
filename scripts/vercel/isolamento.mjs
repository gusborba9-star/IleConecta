// Isolamento Development / Preview / Production no Vercel — procedimento PREPARADO (nada é alterado sem --aplicar --confirmo e AUTORIZADO_PELO_PROPRIETARIO=sim).
// Modos:  plano (padrão, sem rede) | verificar (somente leitura) | aplicar --passo=1|2 --confirmo | reverter --arquivo=snapshot.json --confirmo
//  passo 1: VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY passam a valer SÓ no alvo production (Preview/Development ficam sem backend = modo demonstração, o mesmo que a guarda de build já produz).
//  passo 2: Vercel Authentication "Standard Protection" (all_except_custom_domains): previews e URLs de deployment passam a exigir login da Vercel; os domínios de produção seguem públicos.
// Token só por VERCEL_TOKEN (nunca impresso). O relatório mostra apenas NOMES, alvos e HOST (nunca o valor da chave).
import { writeFileSync, readFileSync } from "node:fs";

export const PROJETO = "prj_t5ujOrQPkmaETTuDbRBgVkSD5MKJ", TIME = "team_YpETl8VTprdnelFt86Gjmll7", CHAVES = ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"];
export const PROTECAO = "all_except_custom_domains";
const host = (v) => { try { return new URL(String(v)).host; } catch { return null; } };

export function avaliar(envs, projeto) {
  const linhas = []; const problemas = [];
  for (const k of CHAVES) {
    const e = (envs ?? []).filter((x) => x.key === k);
    if (e.length === 0) { linhas.push({ nome: k, alvos: [], presente: false }); continue; }
    for (const x of e) {
      const alvos = [...(x.target ?? [])].sort();
      linhas.push({ id: x.id, nome: k, alvos, host: k === "VITE_SUPABASE_URL" ? host(x.value) : null, tipo: k === "VITE_SUPABASE_ANON_KEY" ? (/^sb_publishable_/.test(String(x.value ?? "")) ? "chave publicável" : "valor oculto") : null });
      for (const a of alvos) if (a !== "production") problemas.push(`${k} vale também no alvo ${a}`);
    }
  }
  const prot = projeto?.ssoProtection;
  const protegido = !!prot && !!prot.deploymentType && ["all", "preview", "prod_deployment_urls_and_all_previews", "all_except_custom_domains"].includes(prot.deploymentType);
  if (!protegido) problemas.push("Vercel Authentication desativada: previews e URLs de deployment antigos são públicos");
  return { linhas, protegido, problemas, isolado: problemas.length === 0 };
}

export function criarApi({ token, fetchImpl = fetch, base = "https://api.vercel.com", time = TIME }) {
  const call = async (metodo, caminho, corpo) => {
    const url = `${base}${caminho}${caminho.includes("?") ? "&" : "?"}teamId=${time}`;
    const r = await fetchImpl(url, { method: metodo, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
    const texto = await r.text(); let json = null; try { json = texto ? JSON.parse(texto) : null; } catch { /* corpo não JSON */ }
    if (!r.ok) throw new Error(`Vercel ${metodo} ${caminho.split("?")[0]} → ${r.status}`);   // nunca inclui o corpo (pode conter valores)
    return json;
  };
  return { envs: async () => (await call("GET", `/v9/projects/${PROJETO}/env`)).envs ?? [], projeto: () => call("GET", `/v9/projects/${PROJETO}`),
    alvos: (id, target) => call("PATCH", `/v9/projects/${PROJETO}/env/${id}`, { target }), protecao: (deploymentType) => call("PATCH", `/v9/projects/${PROJETO}`, { ssoProtection: deploymentType ? { deploymentType } : null }) };
}

export function plano() {
  return [
    "PLANO (nada foi executado). Cada passo exige autorização do proprietário.",
    "0. Verificar: node scripts/vercel/isolamento.mjs verificar   (somente leitura; guarda o estado atual)",
    `1. Restringir ${CHAVES.join(" e ")} ao alvo production → PATCH /v9/projects/${PROJETO}/env/{id} {"target":["production"]} (2 chamadas). Afeta só builds FUTUROS; deployments existentes não mudam.`,
    `2. Vercel Authentication (Standard Protection) → PATCH /v9/projects/${PROJETO} {"ssoProtection":{"deploymentType":"${PROTECAO}"}}. Pela documentação da Vercel vale para deployments existentes e futuros; confirmar em UM preview antigo (GET sem login deve responder 401/redirecionar ao login).`,
    "3. Só se o passo 2 não alcançar os previews antigos: remover os 181 pré-#413 (inventário do proprietário), nunca o deployment de produção nem os aliases de produção.",
    "Reversão: reverter --arquivo=<snapshot do passo 1> (devolve os alvos) e, para o passo 2, desativar a Vercel Authentication (reexpõe TODOS os deployments).",
  ].join("\n");
}

export async function executar({ modo = "plano", passo, confirmo = false, autorizado = false, api, arquivo, log = console.log, gravar = (p, c) => writeFileSync(p, c), ler = (p) => readFileSync(p, "utf8") }) {
  if (modo === "plano") { log(plano()); return 0; }
  const relatorio = async () => { const r = avaliar(await api.envs(), await api.projeto()); for (const l of r.linhas) log(`${l.nome}: alvos=[${l.alvos.join(",")}]${l.host ? ` host=${l.host}` : ""}${l.tipo ? ` (${l.tipo})` : ""}`); log(`Vercel Authentication: ${r.protegido ? "ativa" : "DESATIVADA"}`); for (const p of r.problemas) log(`PROBLEMA: ${p}`); log(r.isolado ? "ISOLADO" : "NÃO ISOLADO"); return r; };
  if (modo === "verificar") return (await relatorio()).isolado ? 0 : 3;
  if (modo !== "aplicar" && modo !== "reverter") { log("modo desconhecido"); return 2; }
  if (!confirmo || !autorizado) { log("RECUSADO: operação hospedada exige --confirmo e AUTORIZADO_PELO_PROPRIETARIO=sim. Nada foi alterado."); return 4; }
  if (modo === "reverter") {
    const snap = JSON.parse(ler(arquivo)); for (const e of snap.envs) await api.alvos(e.id, e.alvos); log(`alvos devolvidos: ${snap.envs.length} variável(is)`); await relatorio(); return 0;
  }
  if (passo === 1) {
    const envs = (await api.envs()).filter((e) => CHAVES.includes(e.key));
    if (envs.length !== 2) { log("RECUSADO: estado inesperado (esperadas exatamente as 2 variáveis VITE_SUPABASE_*)."); return 5; }
    if (envs.some((e) => !(e.target ?? []).includes("production"))) { log("RECUSADO: alguma variável não vale em production; alterar deixaria a produção sem backend."); return 5; }
    const snap = arquivo ?? "vercel-envs-antes.json"; gravar(snap, JSON.stringify({ quando: new Date().toISOString(), envs: envs.map((e) => ({ id: e.id, nome: e.key, alvos: e.target })) }));
    for (const e of envs) await api.alvos(e.id, ["production"]);
    log(`passo 1 aplicado; snapshot em ${snap}`); const r = await relatorio(); return r.linhas.every((l) => l.alvos.join() === "production") ? 0 : 6;
  }
  if (passo === 2) { await api.protecao(PROTECAO); log("passo 2 aplicado"); const r = await relatorio(); return r.protegido ? 0 : 6; }
  log("informe --passo=1 ou --passo=2"); return 2;
}

if (/(^|[\\/])isolamento\.mjs$/.test(process.argv[1] ?? "")) {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(x); return m ? [m[1], m[2] ?? true] : [x, true]; }));
  const modo = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "plano";
  const api = modo === "plano" ? null : criarApi({ token: process.env.VERCEL_TOKEN ?? "" });
  if (modo !== "plano" && !process.env.VERCEL_TOKEN) { console.log("falta VERCEL_TOKEN (ambiente)"); process.exit(2); }
  process.exit(await executar({ modo, passo: a.passo ? Number(a.passo) : undefined, confirmo: a.confirmo === true, autorizado: process.env.AUTORIZADO_PELO_PROPRIETARIO === "sim", api, arquivo: typeof a.arquivo === "string" ? a.arquivo : undefined }).catch((e) => { console.log(`erro: ${e.message}`); return 1; }));
}
