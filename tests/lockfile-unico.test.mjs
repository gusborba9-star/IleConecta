import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// Decisão de 23/12/2026: npm é o único gerenciador de pacotes. Um segundo lockfile (bun/yarn/pnpm) seria um inventário paralelo que
// ferramentas e quem usa outro gerenciador leriam, divergindo do que a Vercel e o CI de fato instalam (npm ci).
test("só existe o package-lock.json (sem bun.lock, bun.lockb, yarn.lock ou pnpm-lock.yaml) e a Vercel instala com npm ci", () => {
  for (const f of ["bun.lock", "bun.lockb", "yarn.lock", "pnpm-lock.yaml"]) assert.equal(existsSync(new URL(`../${f}`, import.meta.url)), false, `${f} não deve existir`);
  assert.equal(existsSync(new URL("../package-lock.json", import.meta.url)), true);
  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(vercel.installCommand, "npm ci");
});

test("dependências com correção de segurança ficam em versão exata (sem intervalo móvel) e o SDK do backup também", () => {
  const app = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(app.devDependencies.vite, "6.4.6");
  assert.equal(app.devDependencies["typescript-eslint"], "8.77.0");
  const bk = JSON.parse(readFileSync(new URL("../scripts/backup/package.json", import.meta.url), "utf8"));
  assert.equal(bk.dependencies["@aws-sdk/client-s3"], "3.1197.0");
  const lock = JSON.parse(readFileSync(new URL("../scripts/backup/package-lock.json", import.meta.url), "utf8"));
  assert.equal(lock.packages["node_modules/@aws-sdk/client-s3"].version, "3.1197.0");
  assert.match(lock.packages["node_modules/@aws-sdk/client-s3"].integrity, /^sha512-/);
});
