// Cadastra os segredos do backup no GitHub sem copiar nada à mão e sem mostrar valor na tela. Roda num terminal do PROPRIETÁRIO (GitHub Codespaces, no navegador do celular); nunca no GitHub Actions.
//   segredos.mjs ambientes   cria `backup` e `restauracao`: só a branch main, você como aprovador (não altera ambiente que já exista e esteja certo; para diante do que estiver diferente)
//   segredos.mjs colar       pede os valores que não vêm do B2, escondidos, confere o formato e grava: chaves age, chave do CPF/CNPJ, chave S3 do Supabase
//   segredos.mjs banco       só o BACKUP_DB_URL, na hora da primeira cópia
//   segredos.mjs faltam      lista por NOME o que falta (o GitHub nunca devolve valor)
// Usa o `gh` já aberto com a SUA conta. O token automático do Codespaces não alcança segredos: por isso ele é retirado e o script pede `gh auth login`.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { NOMES, conferirFormato } from "./conferir_segredos.mjs";
export const REPO = "gusborba9-star/IleConecta", AMBIENTES = ["backup", "restauracao"];
export const COLAR = [["backup", "BACKUP_AGE_RECIPIENT"], ["restauracao", "BACKUP_AGE_KEY"], ["restauracao", "ENSAIO_TAX_ID_KEY"], ["backup", "BACKUP_S3_ACCESS_KEY_ID"], ["backup", "BACKUP_S3_SECRET_ACCESS_KEY"]], BANCO = [["backup", "BACKUP_DB_URL"]];
export const ESPERADOS = { backup: NOMES.backup, restauracao: [...NOMES.restauracao, ...NOMES.chave] };
const limpa = (s) => String(s ?? "").split("\n")[0].slice(0, 160);
/** Executa o gh sem o token automático; o valor de um segredo só passa pela entrada padrão, nunca por argumento. */
export function gh(args, input) { const env = { ...process.env }; delete env.GITHUB_TOKEN; delete env.GH_TOKEN; const r = spawnSync("gh", args, { input, encoding: "utf8", env }); return { ok: r.status === 0, saida: String(r.stdout ?? ""), erro: limpa(r.error?.message ?? r.stderr) }; }
export function recusar(E = process.env, tty = process.stdin.isTTY) { return E.CI || E.GITHUB_ACTIONS || !tty ? "recusado: só num terminal seu, com você digitando. Nunca no GitHub Actions." : null; }
export function exigirAcesso(exec = gh) {
  const u = exec(["api", "user", "--jq", ".id"]); if (!u.ok || !/^\d+$/.test(u.saida.trim())) throw new Error("o gh não está com a sua conta. Rode:  unset GITHUB_TOKEN && gh auth login --web --scopes repo");
  const p = exec(["api", `repos/${REPO}`, "--jq", ".permissions.admin"]); if (p.saida.trim() !== "true") throw new Error("esta conta não administra o repositório"); return Number(u.saida.trim());
}
export function motivoFormato(amb, nome, valor) { const alvo = nome in { BACKUP_AGE_KEY: 1, ENSAIO_TAX_ID_KEY: 1 } ? "chave" : amb, x = conferirFormato(alvo, { [nome]: valor }).find((y) => y.nome === nome); return x?.ok ? null : x?.motivo ?? "nome desconhecido"; }
export function gravar({ amb, nome, valor }, exec = gh) {
  if (!ESPERADOS[amb]?.includes(nome)) throw new Error(`segredo fora da lista: ${amb}/${nome}`); const m = motivoFormato(amb, nome, valor); if (m) throw new Error(`${nome}: ${m}`);
  const r = exec(["secret", "set", nome, "--env", amb, "--repo", REPO], valor); if (!r.ok) throw new Error(`${nome}: o GitHub recusou (${r.erro})`);
}
/** Ambiente seguro: só a main, aprovação obrigatória. Existente e diferente: para, sem alterar. */
export function ambientes(id, exec = gh, dizer = () => {}) {
  for (const amb of AMBIENTES) {
    const base = `repos/${REPO}/environments/${amb}`, ler = () => { const r = exec(["api", base]); return r.ok ? JSON.parse(r.saida) : null; }, ramos = () => JSON.parse(exec(["api", `${base}/deployment-branch-policies`]).saida || "{}").branch_policies?.map((b) => b.name) ?? [];
    const falta = (a) => [a?.deployment_branch_policy?.custom_branch_policies === true && ramos().join() === "main" ? null : "não está restrito à main", a?.protection_rules?.some((p) => p.type === "required_reviewers" && p.reviewers?.some((v) => v.reviewer?.id === id)) ? null : "não exige a sua aprovação"].filter(Boolean);
    const antes = ler(); if (antes) { const f = falta(antes); if (f.length) throw new Error(`o ambiente ${amb} já existe e ${f.join(" e ")}. Nada foi alterado: corrigir em Settings, Environments`); dizer(`já existia, conferido: ${amb}`); continue; }
    const c = exec(["api", "-X", "PUT", base, "--input", "-"], JSON.stringify({ reviewers: [{ type: "User", id }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } })); if (!c.ok) throw new Error(`ambiente ${amb}: ${c.erro}`);
    const b = exec(["api", "-X", "POST", `${base}/deployment-branch-policies`, "-f", "name=main"]); if (!b.ok) throw new Error(`ambiente ${amb}: criado, mas sem a restrição à main (${b.erro})`); const f = falta(ler()); if (f.length) throw new Error(`ambiente ${amb}: criado, mas ${f.join(" e ")}`); dizer(`criado e conferido: ${amb}`);
  }
}
export function faltam(exec = gh) { return AMBIENTES.flatMap((amb) => { const r = exec(["secret", "list", "--env", amb, "--repo", REPO, "--json", "name", "--jq", ".[].name"]); if (!r.ok) return [`${amb}: ambiente ausente ou sem acesso`]; const tem = new Set(r.saida.trim().split("\n")); return ESPERADOS[amb].filter((n) => !tem.has(n)).map((n) => `${amb}: ${n}`); }); }
export function terminal() {
  let mudo = false; const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true }), w = rl._writeToOutput?.bind(rl); rl._writeToOutput = (t) => { if (!mudo) w(t); };
  return { perguntar: (t, oculto = false) => new Promise((r) => { process.stdout.write(t); mudo = oculto; rl.question("", (v) => { mudo = false; if (oculto) process.stdout.write("\n"); r(v.trim()); }); }), fechar: () => rl.close() };
}
export async function colar(lista, perguntar, exec = gh, dizer = () => {}) {
  for (const [amb, nome] of lista) for (;;) {
    const valor = await perguntar(`${nome} (colar; não aparece. Enter vazio = pular): `, true); if (!valor) { dizer(`pulado: ${nome}`); break; }
    const m = motivoFormato(amb, nome, valor); if (m) { dizer(`${nome}: ${m}`); continue; } gravar({ amb, nome, valor }, exec); dizer(`gravado em ${amb}: ${nome}`); break;
  }
}
async function cli(modo) {
  if (!["ambientes", "colar", "banco", "faltam"].includes(modo)) { console.log("uso: segredos.mjs <ambientes|colar|banco|faltam>"); return 2; }
  const r = recusar(); if (r) { console.log(r); return 1; } const id = exigirAcesso();
  if (modo === "ambientes") ambientes(id, gh, console.log); else if (modo !== "faltam") { const t = terminal(); try { await colar(modo === "banco" ? BANCO : COLAR, t.perguntar, gh, console.log); } finally { t.fechar(); } }
  const f = faltam(); console.log(f.length ? `\nAinda faltam (só nomes):\n  ${f.join("\n  ")}` : "\nNada falta. Conferir em Actions, Conferir segredos do P2."); return 0;
}
if (process.argv[1]?.endsWith("nuvem/segredos.mjs")) process.exit(await cli(process.argv[2]).catch((e) => { console.log(`PAROU: ${e.message}`); return 1; }));
