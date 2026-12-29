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

test("ritmo: um número só. Vigia, cópia, conferência do GitHub e agenda do banco andam juntos", async () => {
  const { readFileSync } = await import("node:fs"), ler = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const { INTERVALO_H, LIMITE_MIN, horaDeCopia } = await import("../infra/vigia/ritmo.js"), { decidir } = await import("../infra/vigia/vigia.js"), { ATRASO_MAX_MIN, semAuth } = await import("../scripts/backup/backup_horario.mjs"), { atraso } = await import("../scripts/backup/nuvem/evidencia_regras.mjs");
  assert.equal(24 % INTERVALO_H, 0, "o intervalo tem de dividir o dia"); assert.equal(ATRASO_MAX_MIN, LIMITE_MIN);
  const horas = INTERVALO_H === 1 ? "*" : `*/${INTERVALO_H}`, sql = ler("supabase/ops/backup_janela_agendar.sql"); for (const m of [5, 14]) assert.ok(sql.includes(`'${m} ${horas} * * *'`), `agenda do banco no minuto ${m} fora do ritmo`);
  // um dia inteiro da vigia, com a cópia terminando 3 min depois de acionada: aciona uma vez por horário de cópia, nunca fora dele, e nunca avisa
  let ultimo = { quando: "2027-01-01T21:10:00Z", alertas: 0 }, estado = {}, n = 0; const rest = { quando: "2027-01-01T00:00:00Z", aprovado: true };
  for (let t = Date.parse("2027-01-02T00:00:00Z"); t < Date.parse("2027-01-03T00:00:00Z"); t += 60000) { if (![7, 15, 30, 45].includes(new Date(t).getUTCMinutes())) continue;
    const x = decidir({ agora: t, ultimo, restauracao: rest, estado }); estado = x.estado; assert.deepEqual(x.avisos, [], new Date(t).toISOString()); if (x.acionar) { n++; assert.ok(horaDeCopia(t)); ultimo = { quando: new Date(t + 180000).toISOString(), alertas: 0 }; } }
  assert.equal(n, 24 / INTERVALO_H);
  // um horário perdido inteiro: a vigia avisa antes do horário seguinte ao perdido
  const base = Date.parse("2027-01-02T00:10:00Z"), perdido = decidir({ agora: base + LIMITE_MIN * 60000 + 300000, ultimo: { quando: new Date(base).toISOString(), alertas: 0 }, restauracao: rest }); assert.equal(perdido.avisos[0]?.nome, "rpo");
  assert.equal(atraso({ quando: new Date(base).toISOString(), completa: true }, base + LIMITE_MIN * 60000).ok, true); assert.equal(atraso({ quando: new Date(base).toISOString(), completa: true }, base + (LIMITE_MIN + 2) * 60000).ok, false);
  const l = ["; comentário", "5; 2615 1 SCHEMA - auth x", "6; 2615 2 SCHEMA - public x", "7; 0 0 ACL - SCHEMA auth x", "8; 0 0 ACL - SCHEMA public x", "9; 1259 3 TABLE auth users x", "10; 1259 4 TABLE public auth x", "11; 2606 5 FK CONSTRAINT auth t f x", "12; 2606 6 FK CONSTRAINT public t auth_f x", "13; 826 7 DEFAULT ACL auth DEFAULT x"];
  assert.deepEqual(semAuth(l.join("\n")).trim().split("\n").map((x) => x.split(";")[0]), ["6", "8", "10", "12"]);
});
