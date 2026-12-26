// Publicação pelo Environment protegido: recusa na dúvida, não expõe o token e não mexe no fluxo atual.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AMBIENTE, PROIBIDOS, cli, conferirAmbiente, conferirPublicacao, conferirToken } from "../scripts/publicacao/portao.mjs";
const semCom = (f) => readFileSync(f, "utf8").replace(/\s+#.*$/gm, ""), y = semCom(".github/workflows/publicar-funcoes.yml"), [topo, portao, sup] = y.split(/\n {2}(?:portao|supabase):\n/);
const bom = () => ({ protection_rules: [{ type: "required_reviewers", reviewers: [{ type: "User" }] }, { type: "branch_policy" }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }), MAIN = [{ name: "main", type: "branch" }];

test("ambiente: ausente ou com qualquer proteção a menos é recusado", () => {
  assert.deepEqual(conferirAmbiente(bom(), MAIN), []); assert.match(conferirAmbiente(null)[0], /não existe/);
  assert.deepEqual(conferirAmbiente({ protection_rules: [], deployment_branch_policy: null }).length, 2, "o vazio que o GitHub cria sozinho");
  assert.match(conferirAmbiente({ ...bom(), protection_rules: [{ type: "required_reviewers", reviewers: [] }] }, MAIN)[0], /sem aprovação/); assert.match(conferirAmbiente({ ...bom(), can_admins_bypass: true }, MAIN)[0], /pular/);
  for (const r of [[], [...MAIN, { name: "infra/*" }], [{ name: "*" }], [{ name: "main", type: "tag" }], undefined]) assert.equal(conferirAmbiente(bom(), r).length, 1); assert.match(conferirAmbiente({ ...bom(), deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } })[0], /Selected branches/);
});
test("token: largo demais, vencido ou não comprovado é recusado", () => {
  const a = (s) => PROIBIDOS.map(([n]) => [n, s]); assert.deepEqual(conferirToken({ funcoes: 200, alcances: a(403) }), []); assert.equal(conferirToken({ funcoes: 200, alcances: a(200) }).length, PROIBIDOS.length); assert.equal(conferirToken({ funcoes: 200, alcances: a(500) }).length, PROIBIDOS.length, "na dúvida, recusa"); assert.match(conferirToken({ funcoes: 401, alcances: [] })[0], /vencido/); assert.equal(conferirToken({ funcoes: 403, alcances: [] }).length, 1);
});
test("depois de publicar: versão nova, no ar e com o JWT como estava", () => {
  const v = (version, o = {}) => ({ version, status: "ACTIVE", verify_jwt: false, ...o }); assert.deepEqual(conferirPublicacao(v(3), v(4)), []); assert.deepEqual(conferirPublicacao(null, v(1)), []); assert.equal(conferirPublicacao(v(3), v(3)).length, 1); assert.equal(conferirPublicacao(v(3), v(4, { verify_jwt: true })).length, 1); assert.equal(conferirPublicacao(v(3), v(4, { status: "THROTTLED" })).length, 1); assert.equal(conferirPublicacao(v(3), null).length, 1);
});
test("de ponta a ponta com GitHub e Supabase simulados: cada passe só vai ao dono, e o conteúdo sensível nunca aparece", async () => {
  const idas = [], log = console.log, saida = []; let gh = 200, ramos = MAIN, largo = false, versao = 7; const E = { GITHUB_REPOSITORY: "x/y", GITHUB_TOKEN: "PASSE-GH", SUPABASE_ACCESS_TOKEN: "PASSE-SB", PORTAO_ARQUIVO: join(tmpdir(), `portao-${process.pid}.json`) }, R = (s, b) => new Response(JSON.stringify(b), { status: s });
  const f = async (u, o) => { idas.push([u, JSON.stringify(o.headers), o.method ?? "GET"]); if (u.startsWith("https://api.github.com/")) return u.endsWith("deployment-branch-policies") ? R(200, { branch_policies: ramos }) : R(gh, bom()); if (/api-keys|secrets|config/.test(u)) return R(largo ? 200 : 403, { chave: "VALOR-SENSIVEL" }); return u.endsWith("/functions") ? R(200, [{ slug: "payments", version: 7 }]) : R(200, { version: versao, status: "ACTIVE", verify_jwt: false }); };
  console.log = (...a) => saida.push(a.join(" "));
  try {
    assert.equal(await cli(["ambiente"], E, f), 0); gh = 404; assert.equal(await cli(["ambiente"], E, f), 1); gh = 403; assert.equal(await cli(["ambiente"], E, f), 1); gh = 200; ramos = [{ name: "*" }]; assert.equal(await cli(["ambiente"], E, f), 1);
    assert.equal(await cli(["token"], E, f), 0); largo = true; assert.equal(await cli(["token"], E, f), 1); assert.equal(await cli(["token"], { ...E, SUPABASE_ACCESS_TOKEN: "" }, f), 1);
    assert.equal(await cli(["antes", "payments"], E, f), 0); assert.equal(await cli(["depois", "payments"], E, f), 1, "não subiu"); versao = 8; assert.equal(await cli(["depois", "payments"], E, f), 0); assert.equal(await cli(["antes", "../secrets"], E, f), 2); assert.equal(await cli(["antes"], E, f), 2);
  } finally { console.log = log; }
  for (const [u, h, m] of idas) { assert.equal(m, "GET", "só leitura"); assert.equal(h.includes("PASSE-GH"), u.startsWith("https://api.github.com/repos/x/y/")); assert.equal(h.includes("PASSE-SB"), u.startsWith("https://api.supabase.com/v1/projects/filsjhnfrpnqukedlkhf/")); } assert.doesNotMatch(saida.join("\n"), /PASSE|SENSIVEL/);
});
test("workflow: manual, só main, conferir por padrão, ações fixadas, nada interpolado em comando", () => {
  assert.match(topo, /on:\s+workflow_dispatch:/); assert.doesNotMatch(y, /pull_request|push:|schedule:|upload-artifact|cache:/); assert.match(topo, /default: conferir/); assert.match(topo, /permissions:\n {2}contents: read\n/); assert.match(topo, /group: deploy-functions\n/);
  for (const j of [portao, sup]) assert.match(j, /if: github\.ref == 'refs\/heads\/main'/); for (const [, u] of y.matchAll(/uses: (\S+)/g)) assert.match(u, /@[0-9a-f]{40}$/, u); for (const [, r] of y.matchAll(/run: ([^\n]*(?:\n {10,}[^\n]*)*)/g)) assert.doesNotMatch(r, /\$\{\{/);
});
test("workflow: o portão não tem token do Supabase nem cita o Environment; o job do token exige o portão e não instala nada do npm", () => {
  assert.doesNotMatch(portao, /secrets\.|environment:/); assert.match(portao, /portao\.mjs ambiente/); assert.match(sup, new RegExp(`environment: ${AMBIENTE}\n`)); assert.match(sup, /needs: portao/); assert.match(sup, /needs\.portao\.result == 'success'/); assert.doesNotMatch(sup, /npm (ci|i|install|test)|npx/);
  assert.ok(sup.indexOf("portao.mjs token") < sup.indexOf("portao.mjs antes") && sup.indexOf("portao.mjs antes") < sup.indexOf("functions deploy") && sup.indexOf("functions deploy") < sup.indexOf("portao.mjs depois")); assert.equal((sup.match(/secrets\.\w+/g) ?? []).filter((x) => x !== "secrets.SUPABASE_ACCESS_TOKEN").length, 0);
  for (const passo of sup.split(/\n {6}- /).slice(1)) if (/secrets\./.test(passo)) assert.match(passo, /portao\.mjs/);
});
test("o token do Supabase só é usado por estes três workflows; as opções são as mesmas do fluxo atual", () => {
  const usa = readdirSync(".github/workflows").filter((f) => semCom(`.github/workflows/${f}`).includes("SUPABASE_ACCESS_TOKEN")).sort(); assert.deepEqual(usa, ["deploy-functions.yml", "enable-auth-hook.yml", "publicar-funcoes.yml"]);
  const op = (t) => [...t.matchAll(/^ {10}- ([a-z][a-z0-9-]+)$/gm)].map((m) => m[1]); assert.deepEqual(op(y), op(semCom(".github/workflows/deploy-functions.yml"))); assert.equal(op(y).length, 10);
});
test("os fluxos atuais não dependem do Environment novo", () => { for (const f of ["deploy-functions", "enable-auth-hook"]) assert.doesNotMatch(semCom(`.github/workflows/${f}.yml`), /environment:/, f); });
