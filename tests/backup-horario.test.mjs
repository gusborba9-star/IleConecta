import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const y = readFileSync(".github/workflows/backup-horario.yml", "utf8").replace(/^\s*#.*$/gm, "");
test("workflow do backup: agendado, nunca em PR, só main, desligado por padrão, permissões mínimas", () => {
  assert.match(y, /schedule:\s+- cron: "17 \* \* \* \*"/);
  assert.doesNotMatch(y, /pull_request|push:/);
  assert.match(y, /github\.event_name == 'workflow_dispatch' && \(inputs\.origem == 'manual' \|\| vars\.BACKUP_ATIVO == 'true'\)/, "à mão roda antes de ligar o contínuo; a vigia só com BACKUP_ATIVO");
  assert.match(y, /segunda-vigia:\s+if: [^\n]*'schedule' && vars\.BACKUP_ATIVO == 'true'/, "o agendador do GitHub só confere, nunca copia");
  assert.match(y, /BACKUP_EXIGIR_COMPLETO: "true"/); assert.match(y, /BACKUP_EXIGIR_SOMENTE_LEITURA: "true"/); assert.match(y, /PGSSLMODE: require/); assert.doesNotMatch(y, /RCLONE_CONFIG|r2\.|Cloudflare|: auto\b/, "destino único, o B2; a região vem do endereço"); assert.match(y, /BACKUP_DEST_ENDPOINT: "https:\/\/s3\.[a-z0-9-]+\.backblazeb2\.com"/, "endereço não é segredo"); assert.match(y, /\|\| \[ "\$ORIGEM" != manual \] \|\|/, "a agendada nunca dispensa a evidência");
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
test("no workflow, falta de configuração ou dos arquivos do Storage reprova: cópia parcial nunca termina verde", () => {
  const go = (env) => spawnSync("node", ["scripts/backup/backup_horario.mjs"], { encoding: "utf8", env: { PATH: process.env.PATH, BACKUP_EXIGIR_COMPLETO: "true", ...env } });
  const nada = go({}); assert.equal(nada.status, 1); assert.match(nada.stdout, /::error::Backup NÃO executado/);
  const semArquivos = go({ BACKUP_DB_URL: "postgresql://u:SENHA@127.0.0.1:1/x", BACKUP_AGE_RECIPIENT: "age1" + "q".repeat(58), BACKUP_RCLONE_REMOTE: "DEST:b" });
  assert.equal(semArquivos.status, 1); assert.match(semArquivos.stdout, /BACKUP_S3_ENDPOINT/); assert.doesNotMatch(semArquivos.stdout, /SENHA/);
});
