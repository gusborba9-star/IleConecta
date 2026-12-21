// Nivelamento: toda função do repositório pode ser publicada pelo workflow, e o workflow não oferece função que não existe.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";

const wf = readFileSync(new URL("../.github/workflows/deploy-functions.yml", import.meta.url), "utf8");
const options = [...wf.matchAll(/^\s+- ([a-z][a-z0-9-]+)\s*$/gm)].map((m) => m[1]);
const dirs = readdirSync(new URL("../supabase/functions/", import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

test("o workflow oferece exatamente as funções do repositório", () => {
  assert.deepEqual([...options].sort(), [...dirs].sort());
});
test("cada função tem ponto de entrada e o workflow mantém --no-verify-jwt (todas autenticam por conta própria, como em produção)", () => {
  for (const d of dirs) assert.ok(existsSync(new URL(`../supabase/functions/${d}/index.ts`, import.meta.url)), d);
  assert.match(wf, /--no-verify-jwt/);
});
test("o portão de testes roda antes de publicar", () => assert.ok(wf.indexOf("npm test") < wf.indexOf("supabase functions deploy")));
