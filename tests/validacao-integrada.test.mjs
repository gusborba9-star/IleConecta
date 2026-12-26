// O CI precisa rodar banco, funções, financeiro, backup e a pilha real em toda PR (até 24/12/2026 nada disso rodava e regressões passaram em silêncio).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { alvoPermitido, filtrarIndice, PRODUCAO } from "../scripts/backup/restaurar_projeto.mjs";
import { alvoLocal, retratoDoTexto, comparar } from "../scripts/backup/ensaio_restauracao.mjs";
import { montar, CORTE_413 } from "../scripts/vercel/inventario.mjs";
const y = readFileSync(".github/workflows/validacao-integrada.yml", "utf8");
test("roda em toda PR para a main, sem segredos e sem tolerar falha", () => {
  assert.match(y, /pull_request:\n\s+branches: \[main\]/);
  assert.doesNotMatch(y, /secrets\.|continue-on-error|environment:/);
  for (const c of ["rotina_completa.mjs", "pilha_real.mjs montar", "pilha_real.mjs tempo-real", "pilha_real.mjs conferir antes", "backup_horario.mjs", "pilha_real.mjs restaurar", "pilha_real.mjs conferir depois", "nuvem.sh isolar", "nuvem.sh restaurar", "nuvem.sh destruir", "pilha_real.mjs janela", "smoke_api_real.mjs"]) assert.ok(y.includes(c), c);
});
test("a pilha recusa endereço que não seja local e nunca aplica a 0233", () => {
  const r = spawnSync("node", ["scripts/homologacao/pilha_real.mjs", "montar"], { encoding: "utf8", env: { ...process.env, PILHA_DIR: "/tmp/pilha-teste", PILHA_API_URL: `https://${PRODUCAO}.supabase.co`, PILHA_DB_URL: `postgresql://postgres:x@db.${PRODUCAO}.supabase.co:5432/postgres` } });
  assert.equal(r.status, 2); assert.match(r.stderr, /só roda contra a pilha local/);
  assert.match(readFileSync("scripts/homologacao/pilha_real.mjs", "utf8"), /filter\(\(f\) => !f\.startsWith\("0233_"\)\)/);
});
test("a restauração nunca aceita o projeto de produção e filtra o que o destino já tem", () => {
  for (const u of [undefined, "", "http://x", `postgresql://postgres.${PRODUCAO}:x@pooler:5432/postgres`, `postgresql://postgres:x@db.${PRODUCAO}.supabase.co/postgres`]) assert.equal(alvoPermitido(u), false);
  assert.equal(alvoPermitido("postgresql://postgres:x@127.0.0.1:54322/postgres"), true);
  const f = filtrarIndice("; comentário\n10; 2615 2200 SCHEMA - public pg_database_owner\n11; 0 0 ACL - SCHEMA public x\n12; 826 1 DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES postgres\n13; 0 0 ACL public TABLE casas postgres\n14; 1259 1 TABLE public casas postgres");
  assert.deepEqual(f.trim().split("\n").map((l) => l.split(";")[0]), ["13", "14"], "as permissões das tabelas ficam; as do schema e os privilégios padrão não");
});
test("nenhum mecanismo automático aplica migrations no hospedado", () => {
  assert.ok(!readdirSync("supabase").includes("config.toml"));
  for (const f of readdirSync(".github/workflows")) assert.doesNotMatch(readFileSync(`.github/workflows/${f}`, "utf8"), /db push|migration up|link --project-ref/, f);
});
test("inventário Vercel: só preview sem guarda é proposto; produção, atual ou antiga, nunca", () => {
  const d = (id, target, created) => ({ id, target, created, state: "READY", meta: {} }), antes = CORTE_413 - 1, depois = CORTE_413 + 1;
  const al = (uid, alias, deploymentId) => ({ uid, alias, deploymentId });
  const { linhas, resumo } = montar([d("p1", "production", depois), d("p0", "production", antes), d("v0", null, antes), d("v1", null, depois), d("v2", null, antes)], [al("1", "ileconecta.com.br", "p1"), al("2", "ile-conecta.vercel.app", "v2"), al("3", "x-git.vercel.app", "sumiu")]);
  assert.deepEqual(linhas.filter((l) => l.proposta_exclusao).map((l) => l.id), ["v0"]); assert.equal(resumo.aliases_orfaos, 1); assert.equal(resumo.atual, "p1");
  assert.throws(() => montar([d("v0", null, antes)], []), /inventário incompleto/);
});
test("inventário versionado: nenhuma linha de produção ou com alias de domínio é proposta", () => {
  const [c, ...ls] = readFileSync("docs/governanca/inventario_deployments.csv", "utf8").trim().split("\n").map((l) => l.split(",")), g = (l, k) => l[c.indexOf(k)];
  assert.equal(new Set(ls.map((l) => l[0])).size, ls.length); assert.equal(ls.filter((l) => g(l, "atual_producao") === "1").length, 1);
  for (const l of ls.filter((x) => g(x, "proposta_exclusao") === "1")) assert.deepEqual([g(l, "alvo"), g(l, "alias_de_dominio"), g(l, "atual_producao"), g(l, "anterior_a_413")], ["preview", "0", "0", "1"]);
});
test("ensaio de restauração: só em endereço local, e a comparação com o dump acusa linha perdida, trocada ou tabela ausente", () => {
  assert.equal(alvoLocal("postgresql://postgres:postgres@127.0.0.1:54322/postgres"), true);
  for (const u of [undefined, "", `https://${PRODUCAO}.supabase.co`, `postgresql://postgres.${PRODUCAO}:x@aws-0-us-east-1.pooler.supabase.com:5432/postgres`, "http://127.0.0.1.exemplo.com/"]) assert.equal(alvoLocal(u), false, String(u));
  const t = (...ls) => `COPY public.a (id, v) FROM stdin;\n${ls.map((l) => l + "\n").join("")}\\.\n`;
  const a = retratoDoTexto(t("1\tx", "2\ty")); assert.equal(a["public.a"].n, 2);
  assert.deepEqual(comparar(a, retratoDoTexto(t("2\ty", "1\tx")), ["public.a"]), [], "a ordem física não importa");
  for (const b of [t("1\tx"), t("1\tx", "2\tz"), ""]) assert.equal(comparar(a, retratoDoTexto(b), ["public.a"]).length, 1);
  const r = spawnSync("node", ["scripts/backup/ensaio_restauracao.mjs"], { encoding: "utf8", env: { PATH: process.env.PATH, RESTAURAR_DB_URL: `postgresql://x@db.${PRODUCAO}.supabase.co/postgres` } }); assert.equal(r.status, 2);
});
