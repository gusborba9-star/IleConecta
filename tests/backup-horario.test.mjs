import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const y = readFileSync(".github/workflows/backup-horario.yml", "utf8").replace(/^\s*#.*$/gm, "");
test("workflow do backup: agendado, nunca em PR, só main, desligado por padrão, permissões mínimas", () => {
  assert.match(y, /schedule:\s+- cron: "17 \* \* \* \*"/);
  assert.doesNotMatch(y, /pull_request|push:/);
  assert.match(y, /if: github\.ref == 'refs\/heads\/main' && vars\.BACKUP_ATIVO == 'true'/);
  assert.match(y, /permissions:\s+contents: read/);
  assert.match(y, /environment: backup/);
  assert.match(y, /persist-credentials: false/);
});
test("workflow do backup: segredos só como variável de ambiente do passo final; nada é ecoado", () => {
  assert.doesNotMatch(y, /echo[^\n]*(secrets\.|BACKUP_DB_URL|SECRET)/);
  const antes = y.split("Executar o backup")[0];
  assert.doesNotMatch(antes, /secrets\./, "nenhum segredo antes do passo final");
  assert.match(y, /--selftest/);
  assert.match(y, /postgresql-client-17/, "cliente 17 (o projeto é PG17)");
  assert.match(y, /npm ci --prefix scripts\/backup --omit=dev --ignore-scripts/, "dependências S3 só de produção, travadas e sem scripts");
  assert.ok(y.indexOf("npm ci --prefix scripts/backup") < y.indexOf("Executar o backup"), "instala antes de executar");
  assert.match(y, /BACKUP_DEST_SECRET_ACCESS_KEY: \$\{\{ secrets\./, "segredo do destino só vindo de secrets");
});
test("autoteste do script de backup passa (sem rede, sem segredos)", () => {
  const r = spawnSync("node", ["scripts/backup/backup_horario.mjs", "--selftest"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
test("sem configuração o script não faz nada e sai com 0", () => {
  const r = spawnSync("node", ["scripts/backup/backup_horario.mjs"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(r.status, 0); assert.match(r.stdout, /NAO_CONFIGURADO/);
});
