import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import vigia, { decidir, rpoDoDia, rodar, INTERVALO_H, LIMITE_MIN, sinalDeVida } from "../infra/vigia/vigia.js";
import { retratoDoTexto, objetosDoEsquema, aplainar, travasDosLivros } from "../scripts/backup/ensaio_restauracao.mjs";
import { destinatarios } from "../scripts/backup/destinatarios.mjs";
const semComentario = (f) => readFileSync(f, "utf8").replace(/^\s*#.*$/gm, ""), bk = semComentario(".github/workflows/backup-horario.yml"), rs = semComentario(".github/workflows/restauracao-nuvem.yml");
const T = (s) => Date.parse(s), H = 3600000;

test("separação de poderes: quem copia não decifra, quem decifra não entra no banco nem grava no backup", () => {
  assert.doesNotMatch(bk, /BACKUP_AGE_KEY|ENSAIO_TAX_ID_KEY/); assert.doesNotMatch(rs, /BACKUP_DB_URL|BACKUP_S3_|supabase\.co/);
  assert.match(rs, /environment: restauracao/); assert.match(readFileSync("scripts/backup/nuvem/baixar_copia.mjs", "utf8"), /papel: "leitura"/); assert.match(bk, /environment: backup/);
});
test("workflows com segredo: só main, nunca PR, sem artifact nem cache, ações fixadas por SHA, executor fixo", () => {
  for (const y of [bk, rs]) {
    assert.doesNotMatch(y, /pull_request|push:|upload-artifact|actions\/cache|cache:/); assert.match(y, /github\.ref == 'refs\/heads\/main'/); assert.match(y, /permissions:\s+contents: read/);
    for (const u of y.match(/uses: \S+/g)) assert.match(u, /@[0-9a-f]{40}$/, u);
    assert.doesNotMatch(y, /ubuntu-latest/); assert.doesNotMatch(y, /run:[^\n]*\$\{\{/, "nada interpolado em comando");
  }
});
test("restauração: a chave privada só aparece no passo depois do isolamento, e a destruição roda sempre", () => {
  const passos = rs.split(/\n\s+- /), i = (t) => passos.findIndex((p) => p.includes(t));
  assert.deepEqual(passos.map((p, k) => (p.includes("secrets.BACKUP_AGE_KEY") ? k : -1)).filter((k) => k >= 0), [i("nuvem.sh restaurar")]);
  assert.ok(i("nuvem.sh baixar") < i("nuvem.sh isolar") && i("nuvem.sh isolar") < i("nuvem.sh restaurar") && i("nuvem.sh restaurar") < i("nuvem.sh destruir"));
  assert.match(passos[i("nuvem.sh destruir")], /if: always\(\)/); assert.doesNotMatch(passos[i("nuvem.sh destruir")], /secrets\./);
  assert.match(readFileSync("scripts/backup/nuvem/nuvem.sh", "utf8"), /isolado\.ok \] \|\| \{ echo "::error::isolamento não provado/);
});
test("fora de um executor descartável do GitHub o roteiro se recusa a mexer na máquina", () => {
  const r = spawnSync("bash", ["scripts/backup/nuvem/nuvem.sh", "preparar"], { encoding: "utf8", env: { PATH: process.env.PATH } }); assert.equal(r.status, 1); assert.match(r.stdout, /só roda em executor hospedado/);
});
test("vigia: aciona aos 7, insiste aos 15 só se a cópia da hora não veio, e respeita a janela do banco", () => {
  const h = T("2026-12-25T12:00:00Z"), feita = { quando: "2026-12-25T12:08:00Z" }, velha = { quando: "2026-12-25T11:08:00Z" };
  assert.equal(decidir({ agora: h + 7 * 60000, ultimo: velha }).acionar, true); assert.equal(decidir({ agora: h + 15 * 60000, ultimo: feita }).acionar, false);
  assert.equal(decidir({ agora: h + 15 * 60000, ultimo: velha, acionado: h + 7 * 60000 }).acionar, true); assert.equal(decidir({ agora: h + 30 * 60000, ultimo: velha }).acionar, false, "a janela fecha aos 25"); assert.equal(decidir({ agora: h + H + 7 * 60000, ultimo: velha }).acionar, INTERVALO_H === 1, "fora do horário de cópia não aciona: a janela do banco está fechada");
});
test("vigia: avisa quando passa do limite, não repete antes de 6 h, avisa quando resolve; ensaio reprovado também avisa", () => {
  const a = T("2026-12-25T12:30:00Z"), ok = { quando: new Date(a - 86400000).toISOString(), aprovado: true }, u = (m) => ({ quando: new Date(a - m * 60000).toISOString() }), nomes = (x) => x.avisos.map((y) => y.nome + (y.resolvido ? ":ok" : ""));
  assert.deepEqual(nomes(decidir({ agora: a, ultimo: u(LIMITE_MIN - 10), restauracao: ok })), []); assert.deepEqual(nomes(decidir({ agora: a, ultimo: u(LIMITE_MIN + 1), restauracao: ok })), ["rpo"]); assert.deepEqual(nomes(decidir({ agora: a, ultimo: null, restauracao: ok })), ["rpo"]);
  assert.deepEqual(nomes(decidir({ agora: a, ultimo: u(LIMITE_MIN + 110), restauracao: ok, estado: { rpo: a - 2 * H } })), []); assert.deepEqual(nomes(decidir({ agora: a, ultimo: u(500), restauracao: ok, estado: { rpo: a - 7 * H } })), ["rpo"]);
  assert.deepEqual(nomes(decidir({ agora: a, ultimo: u(5), restauracao: ok, estado: { rpo: a - H } })), ["rpo:ok"]);
  assert.deepEqual(nomes(decidir({ agora: a, ultimo: u(5), restauracao: { ...ok, aprovado: false } })), ["ensaio"]); assert.deepEqual(nomes(decidir({ agora: a, ultimo: u(5), restauracao: { ...ok, quando: "2026-11-01T00:00:00Z" } })), ["ensaio"]);
});
test("vigia: RPO real do dia mede o maior buraco, inclusive na virada", () => {
  const cheio = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, "0")}0800`); assert.deepEqual(rpoDoDia("2026-12-24", cheio, T("2026-12-23T23:08:00Z")), { dia: "2026-12-24", copias: 24, maior_intervalo_min: 60, dentro_do_limite: true });
  const real = rpoDoDia("2026-12-24", ["024024", "102611", "174653", "225814"]); assert.equal(real.maior_intervalo_min, 466); assert.equal(real.dentro_do_limite, false); assert.equal(rpoDoDia("2026-12-24", []).maior_intervalo_min, 1440);
});
test("vigia de ponta a ponta com GitHub, e-mail e bucket simulados: desligada não age; e-mail que falha é tentado de novo; token só vai ao GitHub", async () => {
  const m = new Map(), b = { get: async (k) => (m.has(k) ? { text: async () => m.get(k) } : null), put: async (k, v) => void m.set(k, v), list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) };
  const env = { EVIDENCIAS: b, REPOSITORIO: "x/y", TOKEN_GITHUB: "TKG", CHAVE_EMAIL: "TKE", AVISO_DE: "a", AVISO_PARA: "b", LIGADA: "nao" }, idas = []; let email = 500; const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { idas.push([u, JSON.stringify(o)]); return new Response(null, { status: u.includes("resend") ? email : 204 }); };
  try {
    const t = T("2026-12-25T12:07:00Z"); await rodar(env, t); assert.equal(idas.length, 0); assert.equal(m.size, 0); env.LIGADA = "sim";
    await rodar(env, t); assert.ok(idas.some(([u]) => u.endsWith("/backup-horario.yml/dispatches")) && idas.some(([u]) => u.endsWith("/restauracao-nuvem.yml/dispatches"))); assert.ok(m.has("rpo/2026-12-24.json"));
    for (const [u, o] of idas) { assert.equal(o.includes("TKG"), u.startsWith("https://api.github.com/repos/x/y/")); assert.equal(o.includes("TKE"), u.startsWith("https://api.resend.com/")); }
    const n = () => idas.filter(([u]) => u.includes("resend")).length, a = n(); email = 200; await rodar(env, t + 8 * 60000); assert.ok(n() > a, "o aviso não entregue volta"); const c = n(); await rodar(env, t + 23 * 60000); assert.equal(n(), c, "entregue, não repete");
    assert.equal(idas.filter(([u]) => u.includes("restauracao")).length, 1, "um pedido de ensaio por mês");
  } finally { globalThis.fetch = real; }
  assert.equal((await vigia.fetch()).status, 404); assert.doesNotMatch(readFileSync("infra/vigia/wrangler.toml", "utf8"), /^\s*(LIGADA|TOKEN_GITHUB|CHAVE_EMAIL|AVISO_PARA|EVIDENCIA_\w*KEY\w*)\s*=/m, "no arquivo, cada publicação desligaria a vigia ou exporia segredo"); delete env.LIGADA; const antes = idas.length; await rodar(env, T("2026-12-26T12:07:00Z")); assert.equal(idas.length, antes, "sem LIGADA não age"); assert.doesNotMatch(readFileSync("infra/vigia/wrangler.toml", "utf8"), /ileconectabackup2026"|r2_buckets/);
});
test("esquema: função, política ou permissão alterada é acusada; ordem de GRANT e dono não são diferença", () => {
  const bloco = (n, t, c, o = "a") => `--\n-- Name: ${n}; Type: ${t}; Schema: public; Owner: ${o}\n--\n\n${c}\n\n`, a = objetosDoEsquema(bloco("f()", "FUNCTION", "create function f() 1;") + bloco("TABLE t", "ACL", "GRANT A;\nGRANT B;"));
  const b = objetosDoEsquema(bloco("f()", "FUNCTION", "create function f() 1;", "z") + bloco("TABLE t", "ACL", "GRANT B;\nGRANT A;")); assert.deepEqual(a, b); assert.equal(Object.keys(a).length, 2);
  assert.notDeepEqual(a, objetosDoEsquema(bloco("f()", "FUNCTION", "create function f() 2;") + bloco("TABLE t", "ACL", "GRANT A;"))); assert.equal(retratoDoTexto("COPY auth.users (id, email) FROM stdin;\n1\tx\n\\.\n")["auth.users"].cols, "id, email");
});
for (const semSubtle of [false, true]) test(`página do celular${semSubtle ? " aberta como arquivo, sem crypto.subtle" : ""}: sem rede possível, script conferido por hash, senha compatível com o PostgreSQL e chaves aceitas pelo backup`, async () => {
  const h = readFileSync("scripts/backup/gerador/pagina.html", "utf8"), js = /<script>([\s\S]*)<\/script>/.exec(h)[1];
  assert.match(h, /default-src 'none'/); assert.doesNotMatch(h, /connect-src|https?:\/\//); assert.ok(h.includes(`'sha256-${createHash("sha256").update(js).digest("base64")}'`));
  const els = { host: {} }, el = () => ({ replaceChildren(...f) { this.f = f; }, append(...f) { this.f = f; }, setAttribute() {}, set textContent(t) { this.t = t; }, get textContent() { return this.t; } }); let copiado;
  vm.runInNewContext(js, { document: { getElementById: (i) => (els[i] ??= el()), createElement: el }, navigator: { clipboard: { writeText: async (t) => void (copiado = t) } }, crypto: semSubtle ? { getRandomValues: (a) => globalThis.crypto.getRandomValues(a) } : globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, Uint8Array, ArrayBuffer, DataView, console });
  await els["gerar-chaves"].onclick(); const ler = async (s, k) => { await els[s].f[k].f[3].onclick(); return copiado; };
  const mestra = await ler("saida-chaves", 0), ensaio = await ler("saida-chaves", 1), pub = await ler("saida-chaves", 2); assert.match(mestra, /^AGE-SECRET-KEY-1/); assert.notEqual(mestra, ensaio); assert.equal(destinatarios(pub).length, 2);
  assert.doesNotMatch(els["saida-chaves"].f[0].f[2].value, /AGE-SECRET/, "o segredo não fica à mostra na tela");
  els.host.value = "exemplo.com"; await els["gerar-senha"].onclick(); assert.match(els["saida-senha"].t, /Session pooler/);
  els.host.value = "aws-0-us-east-1.pooler.supabase.com"; await els["gerar-senha"].onclick(); const url = await ler("saida-senha", 0), sql = await ler("saida-senha", 1), senha = new URL(url).password;
  assert.ok(senha.length >= 42 && !sql.includes(senha)); assert.match(sql, /with nologin/); const [, sal] = /4096:([^$]+)\$/.exec(sql), { verificador } = await import("../scripts/backup/senha_papel_backup.mjs"); assert.ok(sql.includes(verificador(senha, Buffer.from(sal, "base64"))));
  if (spawnSync("age", ["--version"]).status === 0) for (const k of [mestra, ensaio]) { const c = spawnSync("age", destinatarios(pub).flatMap((x) => ["-r", x]), { input: "conteúdo" }); const d = spawnSync("bash", ["-c", 'age -d -i <(printf "%s\\n" "$K")'], { input: c.stdout, env: { ...process.env, K: k } }); assert.equal(d.stdout.toString(), "conteúdo"); }
});
test("condição equivalente não é diferença; condição diferente é", () => {
  const n = (x) => aplainar(`CONSTRAINT c CHECK (${x}),`);
  assert.equal(n("(((a >= 1) AND (a <= 5)) AND (b > a))"), n("((a >= 1) AND (a <= 5) AND (b > a))")); assert.equal(n("((x = 1) OR ((y = 2) OR (z = 3)))"), n("((x = 1) OR (y = 2) OR (z = 3))"));
  assert.notEqual(n("(((a) AND (b)) OR (c))"), n("((a) AND ((b) OR (c)))")); assert.notEqual(n("((a >= 1) AND (a <= 5))"), n("((a >= 1) AND (a <= 6))")); assert.notEqual(n("((a) AND (b))"), n("((a) OR (b))"));
  const t = "CONSTRAINT c CHECK ((v ~ '( AND '::text) AND (length(v) < 3)),"; assert.equal(aplainar(t), t);
});

test("livros: exige na restauração as travas da origem, sem desculpa para trava que devia existir", () => {
  const h = (n) => `insert into supabase_migrations.schema_migrations values ('2026', '${n}_x');\n`, L = "public.ledger_entries", P = "public.platform_ledger_entries";
  const g = (t, ops, f) => `CREATE TRIGGER x BEFORE ${ops} ON ${t} FOR EACH ROW EXECUTE FUNCTION public.${f}();\n`, plat = g(P, "DELETE OR UPDATE", "platform_billing_immutable");
  const hoje = travasDosLivros(plat, h("0230")); assert.deepEqual(hoje.travas, { [L]: [], [P]: ["update", "delete"] }); assert.equal(hoje.faltas.length, 0); assert.equal(hoje.avisos.length, 4, "o que a origem não barra é dito, não escondido");
  const depois = travasDosLivros(plat + g(L, "DELETE OR UPDATE", "ledger_imutavel") + g(L, "TRUNCATE", "ledger_imutavel") + g(P, "TRUNCATE", "ledger_imutavel"), h("0230") + h("0238")); assert.deepEqual(depois, { travas: { [L]: ["update", "delete", "truncate"], [P]: ["update", "delete", "truncate"] }, faltas: [], avisos: [] });
  assert.equal(travasDosLivros(plat, h("0238")).faltas.length, 4, "migration aplicada e trava sumida: reprova"); assert.equal(travasDosLivros("", h("0230")).faltas.length, 2, "o livro da plataforma nunca pode voltar sem trava");
  assert.deepEqual(travasDosLivros(plat + g(L, "DELETE OR UPDATE", "outra_funcao"), h("0230")).travas[L], [], "gatilho de outra função não conta como trava");
});

test("vigia: sinal de vida uma vez por semana, com a situação real; e-mail que falha é tentado de novo", async () => {
  const a = T("2027-01-04T12:07:00Z"), DIA = 86400000, u = { quando: new Date(a - 5 * 60000).toISOString() }, r = { quando: new Date(a - 3 * DIA).toISOString(), aprovado: true };
  assert.match(sinalDeVida({ agora: a, ultimo: u, restauracao: r }), /há 5 minutos.*há 3 dia\(s\): aprovada[^]*Se ele parar de chegar/); assert.equal(sinalDeVida({ agora: a, ultimo: u, restauracao: r, anterior: a - 6 * DIA }), null); assert.ok(sinalDeVida({ agora: a, ultimo: u, restauracao: r, anterior: a - 7 * DIA }));
  assert.match(sinalDeVida({ agora: a, ultimo: null, restauracao: { ...r, aprovado: false } }), /Nenhuma cópia.*REPROVADA/);
});
test("vigia: prova aprovada há pouco dispensa o pedido do mês; antiga ou reprovada, não", async () => {
  const real = globalThis.fetch; try { for (const [dias, aprovado, pede] of [[3, true, 0], [24, true, 0], [26, true, 1], [3, false, 1], [null, null, 1]]) {
    const t = T("2027-01-04T12:07:00Z"), m = new Map(dias === null ? [] : [["estado/restauracao.json", JSON.stringify({ quando: new Date(t - dias * 86400000).toISOString(), aprovado })]]), idas = []; let email = 500;
    const b = { get: async (k) => (m.has(k) ? { text: async () => m.get(k) } : null), put: async (k, v) => void m.set(k, v), list: async () => ({ objects: [] }) }, env = { EVIDENCIAS: b, REPOSITORIO: "x/y", LIGADA: "sim" };
    globalThis.fetch = async (x, o) => { idas.push([x, o.body]); return new Response(null, { status: x.includes("resend") ? email : 204 }); };
    await rodar(env, t); assert.equal(idas.filter(([x]) => x.includes("restauracao-nuvem")).length, pede, `${dias} ${aprovado}`); assert.equal(JSON.parse(m.get("estado/vigia.json")).vivo_em, null, "não entregue: não conta");
    email = 200; const vivos = () => idas.filter(([, c]) => /vigia está ativa/.test(c)).length, n = vivos(); await rodar(env, t + 8 * 60000); assert.equal(vivos(), n + 1); await rodar(env, t + 23 * 60000); assert.equal(vivos(), n + 1); } } finally { globalThis.fetch = real; }
});
