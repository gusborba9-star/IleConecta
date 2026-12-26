// Publicação pelo Environment protegido: recusa na dúvida, não expõe o token e não mexe no fluxo atual.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AMBIENTE, CRITICAS, DEMAIS, NECESSARIAS, REVISOR, SEM_PROVA, cli, conferirAmbiente, conferirAprovacao, conferirPublicacao, conferirToken, julgar } from "../scripts/publicacao/portao.mjs";
const semCom = (f) => readFileSync(f, "utf8").replace(/\s+#.*$/gm, ""), y = semCom(".github/workflows/publicar-funcoes.yml"), [topo, portao, sup] = y.split(/\n {2}(?:portao|supabase):\n/);
const DONO = { login: "gusborba9-star", id: 242320409, type: "User" }, rev = (...us) => us.map((reviewer) => ({ type: "User", reviewer })), TODAS = [...CRITICAS, ...DEMAIS], ESPEC = JSON.parse(readFileSync("tests/dados/supabase_permissoes.json", "utf8")).permissoes;
const bom = (reviewers = rev(DONO), o = {}) => ({ protection_rules: [{ type: "required_reviewers", prevent_self_review: false, reviewers, ...o }, { type: "branch_policy" }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }), MAIN = [{ name: "main", type: "branch" }];

test("ambiente: ausente ou com qualquer proteção a menos é recusado", () => {
  assert.deepEqual(conferirAmbiente(bom(), MAIN), []); assert.match(conferirAmbiente(null)[0], /não existe/);
  assert.deepEqual(conferirAmbiente({ protection_rules: [], deployment_branch_policy: null }).length, 2, "o vazio que o GitHub cria sozinho");
  assert.match(conferirAmbiente({ ...bom(), protection_rules: [{ type: "required_reviewers", reviewers: [] }] }, MAIN)[0], /sem aprovação/); assert.match(conferirAmbiente({ ...bom(), can_admins_bypass: true }, MAIN)[0], /pular/);
  for (const r of [[], [...MAIN, { name: "infra/*" }], [{ name: "*" }], [{ name: "main", type: "tag" }], undefined]) assert.equal(conferirAmbiente(bom(), r).length, 1); assert.match(conferirAmbiente({ ...bom(), deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } })[0], /Selected branches/);
});
test("revisor: só o proprietário, pelo número da conta E pelo nome, e sozinho", () => {
  const r = (...a) => conferirAmbiente(bom(...a), MAIN), nao = /não é o autorizado/; assert.deepEqual(REVISOR, { id: 242320409, login: "gusborba9-star" }); assert.deepEqual(r(), []);
  assert.match(r([])[0], /sem aprovação/); assert.match(r(undefined, { reviewers: undefined })[0], /sem aprovação/); assert.match(conferirAmbiente({ ...bom(), protection_rules: [{ type: "wait_timer", wait_timer: 30 }] }, MAIN)[0], /sem aprovação/);
  assert.match(r(rev({ ...DONO, id: 1, login: "outra-pessoa" }))[0], nao); assert.match(r(rev({ ...DONO, id: 1 }))[0], nao, "mesmo nome, outra conta"); assert.match(r(rev({ ...DONO, login: "gusborba9" }))[0], nao, "mesma conta, outro nome: parar e conferir"); assert.match(r(rev({ ...DONO, id: "242320409" }))[0], nao, "número como texto"); assert.match(r(rev({ ...DONO, type: "Bot" }))[0], nao); assert.match(r([{ type: "User" }])[0], nao, "sem identidade");
  const time = { type: "Team", reviewer: { id: 242320409, name: "gusborba9-star", slug: "gusborba9-star" } }; assert.match(r([time])[0], nao, "time com o mesmo número"); assert.match(r([...rev(DONO), time])[0], /outro revisor/); assert.match(r(rev(DONO, { login: "x", id: 2, type: "User" }))[0], /outro revisor/); assert.match(r(rev({ login: "x", id: 2, type: "User" }, DONO))[0], /outro revisor/);
  assert.match(r(undefined, { prevent_self_review: true })[0], /Prevent self-review/);
});
test("aprovação: precisa constar nesta execução, ser do proprietário e deste Environment", () => {
  const a = (o = {}) => ({ state: "approved", environments: [{ name: AMBIENTE }], user: DONO, ...o }); assert.deepEqual(conferirAprovacao([a()], "1"), []); assert.deepEqual(conferirAprovacao([a(), a({ environments: [{ name: "backup" }], user: { id: 9 } })], 1), []);
  for (const h of [[], null, { message: "x" }, [a({ environments: [{ name: "backup" }] })]]) assert.match(conferirAprovacao(h, "1")[0], /não há aprovação/); for (const o of [{ user: { ...DONO, id: 9 } }, { user: null }, { state: "rejected" }]) { assert.match(conferirAprovacao([a(o)], "1")[0], /não é do revisor/); assert.equal(conferirAprovacao([a(), a(o)], "1").length, 1); }
  for (const t of ["2", undefined, ""]) assert.match(conferirAprovacao([a()], t)[0], /repetida/);
});
const barradas = (troca = {}) => TODAS.map(([n]) => [n, troca[n] ?? "barrado"]);
test("token: QUALQUER permissão a mais entre as testáveis reprova; sem prova nas críticas, também", () => {
  assert.deepEqual(conferirToken({ funcoes: 200, resultados: barradas() }).erros, []); for (const [n] of TODAS) assert.deepEqual(conferirToken({ funcoes: 200, resultados: barradas({ [n]: "alcança" }) }).erros, [`permissão a mais: ${n}`]);
  for (const [n] of CRITICAS) assert.match(conferirToken({ funcoes: 200, resultados: barradas({ [n]: "HTTP 500" }) }).erros[0], new RegExp(`sem prova de que falta ${n} `)); for (const [n] of DEMAIS) { const x = conferirToken({ funcoes: 200, resultados: barradas({ [n]: "HTTP 404" }) }); assert.deepEqual(x.erros, []); assert.equal(x.avisos.length, 1); }
  assert.equal(conferirToken({ funcoes: 200, resultados: [] }).erros.length, CRITICAS.length, "nada testado não aprova"); assert.match(conferirToken({ funcoes: 401, resultados: barradas() }).erros[0], /vencido/); assert.match(conferirToken({ funcoes: 403, resultados: barradas() }).erros[0], /não lê/);
});
test("403 só prova alguma coisa quando diz que falta exatamente a permissão testada", () => {
  assert.equal(julgar("auth_config_read", 403, ["auth_config_read"]), "barrado"); assert.equal(julgar("auth_config_read", 403, ["auth_config:read"]), "barrado"); assert.equal(julgar("auth_config_read", 200), "alcança"); assert.equal(julgar("auth_config_read", 204), "alcança");
  for (const f of [undefined, [], ["storage_read"], "auth_config_read"]) assert.match(julgar("auth_config_read", 403, f), /sem dizer/); for (const h of [401, 404, 429, 500, 302]) assert.equal(julgar("auth_config_read", h, ["auth_config_read"]), `HTTP ${h}`);
});
test("cobertura: as 73 permissões da especificação oficial têm destino, uma vez só, e cada leitura prova a permissão que diz provar", () => {
  const nomes = [...NECESSARIAS, ...TODAS.map(([n]) => n), ...SEM_PROVA]; assert.equal(new Set(nomes).size, nomes.length); assert.deepEqual([...nomes].sort(), Object.keys(ESPEC).sort()); assert.equal(nomes.length, 73);
  for (const [n, c] of TODAS) assert.ok(ESPEC[n].includes(c.replace("filsjhnfrpnqukedlkhf", "{ref}")), `${n} ${c}`);
});
test("a frase final só afirma o que foi testado", () => {
  const { resumo } = conferirToken({ funcoes: 200, resultados: barradas({ snippets_read: "HTTP 404" }) }); assert.match(resumo, new RegExp(`barrado em ${TODAS.length - 1} de ${TODAS.length} permissões testadas por leitura`)); assert.match(resumo, new RegExp(`NÃO testadas: ${SEM_PROVA.length} `)); assert.match(resumo, /não comprova privilégio mínimo/);
  for (const f of ["scripts/publicacao/portao.mjs", ".github/workflows/publicar-funcoes.yml", "docs/governanca/ATIVACAO_SUPABASE_PRODUCAO.md"]) assert.doesNotMatch(readFileSync(f, "utf8"), /nada além|no mínimo necessário/i, f);
});
test("depois de publicar: versão nova, no ar e com o JWT como estava", () => {
  const v = (version, o = {}) => ({ version, status: "ACTIVE", verify_jwt: false, ...o }); assert.deepEqual(conferirPublicacao(v(3), v(4)), []); assert.deepEqual(conferirPublicacao(null, v(1)), []); assert.equal(conferirPublicacao(v(3), v(3)).length, 1); assert.equal(conferirPublicacao(v(3), v(4, { verify_jwt: true })).length, 1); assert.equal(conferirPublicacao(v(3), v(4, { status: "THROTTLED" })).length, 1); assert.equal(conferirPublicacao(v(3), null).length, 1);
});
test("de ponta a ponta com GitHub e Supabase simulados: cada passe só vai ao dono, e o conteúdo sensível nunca aparece", async () => {
  const idas = [], log = console.log, saida = []; let gh = 200, ramos = MAIN, largo = null, versao = 7, quem = DONO; const E = { GITHUB_REPOSITORY: "x/y", GITHUB_TOKEN: "PASSE-GH", GITHUB_RUN_ID: "77", GITHUB_RUN_ATTEMPT: "1", SUPABASE_ACCESS_TOKEN: "PASSE-SB", PORTAO_ARQUIVO: join(tmpdir(), `portao-${process.pid}.json`) }, R = (s, b) => new Response(JSON.stringify(b), { status: s });
  const f = async (u, o) => { idas.push([u, JSON.stringify(o.headers), o.method ?? "GET"]); if (u.endsWith("/approvals")) return R(gh, [{ state: "approved", environments: [{ name: AMBIENTE }], user: quem }]); if (u.startsWith("https://api.github.com/")) return u.endsWith("deployment-branch-policies") ? R(200, { branch_policies: ramos }) : R(gh, bom()); const alvo = TODAS.find(([, c]) => u === `https://api.supabase.com${c}`); if (alvo) return largo === alvo[0] ? R(200, { chave: "VALOR-SENSIVEL" }) : R(403, { message: "VALOR-SENSIVEL", missing_permissions: TODAS.filter(([, c]) => c === alvo[1]).map(([n]) => n) }); return u.endsWith("/functions") ? R(200, [{ slug: "payments", version: 7 }]) : R(200, { version: versao, status: "ACTIVE", verify_jwt: false }); };
  console.log = (...a) => saida.push(a.join(" "));
  try {
    assert.equal(await cli(["ambiente"], E, f), 0); gh = 404; assert.equal(await cli(["ambiente"], E, f), 1); gh = 403; assert.equal(await cli(["ambiente"], E, f), 1); gh = 200; ramos = [{ name: "*" }]; assert.equal(await cli(["ambiente"], E, f), 1);
    assert.equal(await cli(["token"], E, f), 0); for (const n of ["api_gateway_keys_read", "snippets_read", "projects_read"]) { largo = n; assert.equal(await cli(["token"], E, f), 1, n); } largo = null;
    ramos = MAIN; assert.equal(await cli(["aprovacao"], E, f), 0); quem = { ...DONO, id: 5 }; assert.equal(await cli(["aprovacao"], E, f), 1); quem = DONO; gh = 403; assert.equal(await cli(["aprovacao"], E, f), 1); gh = 200; assert.equal(await cli(["aprovacao"], { ...E, GITHUB_RUN_ATTEMPT: "2" }, f), 1); assert.equal(await cli(["token"], { ...E, SUPABASE_ACCESS_TOKEN: "" }, f), 1);
    assert.equal(await cli(["antes", "payments"], E, f), 0); assert.equal(await cli(["depois", "payments"], E, f), 1, "não subiu"); versao = 8; assert.equal(await cli(["depois", "payments"], E, f), 0); assert.equal(await cli(["antes", "../secrets"], E, f), 2); assert.equal(await cli(["antes"], E, f), 2);
  } finally { console.log = log; }
  for (const [u, h, m] of idas) { assert.equal(m, "GET", "só leitura"); assert.equal(h.includes("PASSE-GH"), u.startsWith("https://api.github.com/repos/x/y/")); assert.equal(h.includes("PASSE-SB"), u.startsWith("https://api.supabase.com/v1/")); } assert.doesNotMatch(saida.join("\n"), /PASSE|SENSIVEL/);
});
test("workflow: manual, só main, conferir por padrão, ações fixadas, nada interpolado em comando", () => {
  assert.match(topo, /on:\s+workflow_dispatch:/); assert.doesNotMatch(y, /pull_request|push:|schedule:|upload-artifact|cache:/); assert.match(topo, /default: conferir/); assert.match(topo, /permissions:\n {2}contents: read\n/); assert.match(topo, /group: deploy-functions\n/);
  for (const j of [portao, sup]) assert.match(j, /if: github\.ref == 'refs\/heads\/main'/); for (const [, u] of y.matchAll(/uses: (\S+)/g)) assert.match(u, /@[0-9a-f]{40}$/, u); for (const [, r] of y.matchAll(/run: ([^\n]*(?:\n {10,}[^\n]*)*)/g)) assert.doesNotMatch(r, /\$\{\{/);
});
test("workflow: o portão não tem token do Supabase nem cita o Environment; o job do token exige o portão e não instala nada do npm", () => {
  assert.doesNotMatch(portao, /secrets\.|environment:/); assert.match(portao, /portao\.mjs ambiente/); assert.match(sup, new RegExp(`environment: ${AMBIENTE}\n`)); assert.match(sup, /needs: portao/); assert.match(sup, /needs\.portao\.result == 'success'/); assert.doesNotMatch(sup, /npm (ci|i|install|test)|npx/);
  assert.ok(sup.indexOf("portao.mjs aprovacao") > 0 && sup.indexOf("portao.mjs aprovacao") < sup.indexOf("secrets.") && sup.indexOf("portao.mjs aprovacao") < sup.indexOf("setup-cli"), "quem aprovou vem antes do token"); assert.ok(sup.indexOf("portao.mjs token") < sup.indexOf("portao.mjs antes") && sup.indexOf("portao.mjs antes") < sup.indexOf("functions deploy") && sup.indexOf("functions deploy") < sup.indexOf("portao.mjs depois")); assert.equal((sup.match(/secrets\.\w+/g) ?? []).filter((x) => x !== "secrets.SUPABASE_ACCESS_TOKEN").length, 0);
  for (const passo of sup.split(/\n {6}- /).slice(1)) if (/secrets\./.test(passo)) assert.match(passo, /portao\.mjs/);
});
test("o token do Supabase só é usado por estes três workflows; as opções são as mesmas do fluxo atual", () => {
  const usa = readdirSync(".github/workflows").filter((f) => semCom(`.github/workflows/${f}`).includes("SUPABASE_ACCESS_TOKEN")).sort(); assert.deepEqual(usa, ["deploy-functions.yml", "enable-auth-hook.yml", "publicar-funcoes.yml"]);
  const op = (t) => [...t.matchAll(/^ {10}- ([a-z][a-z0-9-]+)$/gm)].map((m) => m[1]); assert.deepEqual(op(y), op(semCom(".github/workflows/deploy-functions.yml"))); assert.equal(op(y).length, 10);
});
test("os fluxos atuais não dependem do Environment novo", () => { for (const f of ["deploy-functions", "enable-auth-hook"]) assert.doesNotMatch(semCom(`.github/workflows/${f}.yml`), /environment:/, f); });
