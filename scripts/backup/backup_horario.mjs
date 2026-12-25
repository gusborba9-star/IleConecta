// Backup HORÁRIO do projeto Supabase para fora do provedor (meta de RPO 1 h no plano Free, melhor esforço). Roda no GitHub Actions (workflow backup-horario).
// Camadas SEPARADAS: (1) dump lógico do PostgreSQL (schemas public + auth + storage = dados, Auth e METADADOS do Storage); (2) esquema com permissões (GRANT/RLS) em texto;
// (3) BYTES dos arquivos do Storage (cópia só-acrescenta, via API S3 do Supabase). Tudo criptografado com `age` ANTES de sair do runner (chave pública; a privada fica só com o proprietário).
// Segredos entram só por variável de ambiente e nunca são impressos. Sem configuração completa, NÃO faz nada e diz o que falta.
// Uso: node scripts/backup/backup_horario.mjs            (executa)    |   node scripts/backup/backup_horario.mjs --selftest   (sem rede e sem segredos)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { destinatarios, argsDe } from "./destinatarios.mjs";
import { join } from "node:path";

export const ATRASO_MAX_MIN = 90;
const OBRIGATORIAS = ["BACKUP_DB_URL", "BACKUP_AGE_RECIPIENT", "BACKUP_RCLONE_REMOTE"];
const STORAGE = ["BACKUP_S3_ENDPOINT", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY"];

/** O que falta para o backup rodar (nomes só, nunca valores). */
export function faltando(env) {
  const f = OBRIGATORIAS.filter((k) => !String(env[k] ?? "").trim());
  if (env.BACKUP_AGE_RECIPIENT && !destinatarios(env.BACKUP_AGE_RECIPIENT)) f.push("BACKUP_AGE_RECIPIENT (formato age1… inválido: use a chave PÚBLICA)");
  if (env.BACKUP_DB_URL && !/^postgres(ql)?:\/\//.test(String(env.BACKUP_DB_URL).trim())) f.push("BACKUP_DB_URL (formato inválido)");
  return f;
}
export const storageConfigurado = (env) => STORAGE.every((k) => String(env[k] ?? "").trim());

/** Nome do objeto horário: db/AAAA-MM-DD/HHMM.dump.age (UTC). */
export function nomeDoObjeto(prefixo, agora, ext) {
  const iso = agora.toISOString();
  return `${prefixo}/${iso.slice(0, 10)}/${iso.slice(11, 13)}${iso.slice(14, 16)}.${ext}`;
}
/** Idade em minutos do objeto mais novo da lista [{Path, ModTime}]; null se não há nenhum. */
export function idadeDoMaisNovoMin(lista, agora) {
  const t = (lista ?? []).map((x) => Date.parse(x.ModTime)).filter(Number.isFinite);
  return t.length ? Math.round((agora.getTime() - Math.max(...t)) / 60000) : null;
}
/** Retenção: horários por 48 h; depois só a PRIMEIRA cópia de cada dia (UTC), por 30 dias; nada além disso. Devolve os caminhos a apagar.
 *  (Antes valia "a das 00h": o GitHub atrasa ou pula agendamentos, e um dia sem a execução das 00h ficaria sem nenhuma cópia.) */
export function paraApagar(lista, agora) {
  const xs = (lista ?? []).map((x) => ({ p: x.Path, m: /(\d{4}-\d{2}-\d{2})\/(\d{4})\./.exec(x.Path ?? ""), idadeH: (agora.getTime() - Date.parse(x.ModTime)) / 3600000 })).filter((x) => x.m && Number.isFinite(x.idadeH));
  const primeira = {}; for (const { m } of xs) if (!primeira[m[1]] || m[2] < primeira[m[1]]) primeira[m[1]] = m[2];
  return xs.filter((x) => x.idadeH > 24 * 30 || (x.idadeH > 48 && x.m[2] !== primeira[x.m[1]])).map((x) => x.p);
}
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
function run(cmd, args, { env = process.env, input } = {}) {
  const r = spawnSync(cmd, args, { env, input, encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${cmd} falhou (${r.status}): ${String(r.stderr ?? "").replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***").slice(0, 300)}`);
  return r.stdout;
}
/** Papel sem visão das rotinas ou dos gatilhos geraria um backup que restaura pela metade: reprova em vez de guardar incompleto. */
export function conferirComplementos(txt) {
  const n = (re) => (String(txt).match(re) ?? []).length;
  const f = [[/^drop trigger if exists .* on auth\.users;/gm, "gatilhos em auth.users"], [/cron\.schedule\(/g, "rotinas (o papel do backup precisa de BYPASSRLS para ver cron.job)"], [/^drop policy if exists .* on storage\./gm, "políticas do Storage"]].filter(([re]) => n(re) === 0).map(([, t]) => t);
  if (f.length) throw new Error(`complementos incompletos: sem ${f.join("; ")}`);
}
/** Sessões, tokens e desafios do Auth: a restauração não os usa (todos entram de novo) e, copiados, dariam acesso a contas. */
export const AUTH_SEM_DADOS = ["sessions", "refresh_tokens", "one_time_tokens", "flow_state", "mfa_challenges", "mfa_amr_claims", "webauthn_challenges", "saml_relay_states", "oauth_authorizations", "oauth_client_states"];
/** O que torna a credencial perigosa demais para ficar num workflow; vazio = só leitura. */
export const SQL_EXCESSOS = `select concat_ws(', ', case when r.rolsuper then 'superusuário' end, case when r.rolcreaterole or r.rolcreatedb or r.rolreplication then 'administração' end,
  case when exists (select 1 from pg_auth_members m where m.member = r.oid and m.roleid <> 'pg_read_all_data'::regrole) then 'papel privilegiado' end,
  case when exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','auth','storage','vault','supabase_migrations','cron') and n.nspname || '.' || c.relname <> 'cron.job_run_details'
    and c.relkind in ('r','p') and has_table_privilege(r.oid, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) then 'escrita em tabelas' end,
  case when has_schema_privilege(r.oid, 'public', 'CREATE') then 'criação de objetos' end) from pg_roles r where r.rolname = current_user`;
export function cifrar(arquivoIn, arquivoOut, recipient) { run("age", [...argsDe(recipient), "-o", arquivoOut, arquivoIn]); }

async function executar(env) {
  const falta = faltando(env);
  const exigir = env.BACKUP_EXIGIR_COMPLETO === "true";   // no workflow é sempre true: cópia que não aconteceu, ou sem os arquivos, não pode terminar verde
  if (exigir && !storageConfigurado(env)) falta.push(...STORAGE.filter((k) => !String(env[k] ?? "").trim()));
  if (falta.length && exigir) { console.log(`::error::Backup NÃO executado. Falta: ${falta.join(", ")}.`); console.log("NAO_CONFIGURADO"); return 1; }
  if (falta.length) { console.log(`::warning::Backup horário NÃO configurado. Falta: ${falta.join(", ")}.`); console.log("NAO_CONFIGURADO"); return 0; }
  const agora = new Date(); const dir = mkdtempSync(join(tmpdir(), "bk-")); const remote = env.BACKUP_RCLONE_REMOTE.replace(/\/+$/, "");
  const rc = (...a) => run("rclone", a, { env });
  let atrasado = null, bytesFalhou = false;
  try {
    // 0) vigia: a cópia anterior está em dia? (o próprio agendamento do GitHub pode atrasar/pular)
    try { const l = JSON.parse(rc("lsjson", "-R", "--files-only", `${remote}/db`) || "[]"); const m = idadeDoMaisNovoMin(l, agora); if (m === null) console.log("primeira execução: nenhuma cópia anterior"); else if (m > ATRASO_MAX_MIN) atrasado = m; }
    catch { console.log("sem cópia anterior legível (primeira execução ou destino vazio)"); }
    // trava: no workflow a credencial precisa ser o papel só de leitura (supabase/ops/papel_backup_leitura.sql)
    if (env.BACKUP_EXIGIR_SOMENTE_LEITURA === "true") { const x = run("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", SQL_EXCESSOS, "-d", env.BACKUP_DB_URL]).trim(); if (x) throw new Error(`credencial do banco com privilégio além da leitura (${x}): use o papel backup_leitura`); }
    // 1) dump lógico (dados + Auth + metadados do Storage) e 2) esquema com permissões
    const dump = join(dir, "db.dump"), esq = join(dir, "schema.sql");
    run("pg_dump", ["-Fc", "--no-owner", "--schema=public", "--schema=auth", "--schema=storage", ...AUTH_SEM_DADOS.map((t) => `--exclude-table-data=auth.${t}`), "-f", dump, env.BACKUP_DB_URL]);
    run("pg_dump", ["-s", "--schema=public", "--schema=storage", "-f", esq, env.BACKUP_DB_URL]);
    if (statSync(dump).size < 10000) throw new Error("dump suspeitosamente pequeno: abortado");
    // complementos: o que um projeto novo não recebe do dump (gatilhos em auth.users, políticas do Storage, Realtime, rotinas, histórico) — ver complementos.sql
    const comp = join(dir, "complementos.out.sql");
    const linhas = run("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", new URL("./complementos.sql", import.meta.url).pathname, "-d", env.BACKUP_DB_URL]);
    conferirComplementos(linhas); writeFileSync(comp, linhas);
    const man = { quando: agora.toISOString(), dump_sha256: sha(dump), dump_bytes: statSync(dump).size, schema_sha256: sha(esq), complementos_sha256: sha(comp), versao_pg_dump: run("pg_dump", ["--version"]).trim() };
    for (const [arq, pref, ext] of [[dump, "db", "dump.age"], [esq, "schema", "sql.age"], [comp, "complementos", "sql.age"]]) { const enc = join(dir, `${pref}.enc`); cifrar(arq, enc, env.BACKUP_AGE_RECIPIENT); rc("copyto", enc, `${remote}/${nomeDoObjeto(pref, agora, ext)}`); }
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(man)); rc("copyto", join(dir, "manifest.json"), `${remote}/${nomeDoObjeto("manifest", agora, "json")}`);
    // 3) bytes dos arquivos do Storage (cópia append-only com manifesto e verificação: scripts/backup/storage_bytes.mjs); falha aqui reprova a execução, mas depois do dump
    if (storageConfigurado(env)) {
      const r = spawnSync("node", [new URL("./storage_bytes.mjs", import.meta.url).pathname, "backup"], { env, encoding: "utf8", maxBuffer: 1 << 26 });
      console.log(String(r.stdout ?? "").trim().split("\n").slice(-25).join("\n")); if (r.status !== 0) { console.log(`::error::Cópia dos bytes do Storage falhou (código ${r.status}): ${String(r.stderr ?? "").replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***").slice(0, 200)}`); bytesFalhou = true; }
    } else console.log("::warning::Bytes do Storage NÃO copiados: faltam BACKUP_S3_ENDPOINT / BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY (os metadados vão no dump; os arquivos não).");
    // retenção
    let naoApagou = 0;
    for (const pref of ["db", "schema", "complementos", "manifest"]) {
      let l = []; try { l = paraApagar(JSON.parse(rc("lsjson", "-R", "--files-only", `${remote}/${pref}`) || "[]"), agora); } catch { naoApagou++; }
      for (const p of l) try { rc("deletefile", `${remote}/${pref}/${p}`); } catch { naoApagou++; }   // uma recusa (trava de retenção no destino) não impede as demais
    }
    if (naoApagou) console.log(`::warning::Retenção: ${naoApagou} cópia(s) antiga(s) não puderam ser apagadas (trava ou permissão do destino). O backup de agora está íntegro.`);
    console.log(`backup concluído ${man.quando}: dump ${man.dump_bytes} bytes, sha256 ${man.dump_sha256.slice(0, 12)}…`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  // resumo sem dado nenhum do projeto, para as evidências (scripts/backup/nuvem/evidencia.mjs)
  if (env.BACKUP_RESUMO_FILE) writeFileSync(env.BACKUP_RESUMO_FILE, JSON.stringify({ quando: agora.toISOString(), terminou: new Date().toISOString(), completa: !bytesFalhou, anterior_min: atrasado }));
  if (bytesFalhou) return 1;
  if (atrasado !== null) { console.log(`::error::A cópia anterior tinha ${atrasado} min (limite ${ATRASO_MAX_MIN}): o RPO de 1 h foi violado. Esta execução já refez a cópia.`); return 1; }
  return 0;
}

function selftest() {
  let bad = 0, total = 0; const ok = (n, c) => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}`); if (!c) bad++; };
  const AGE = "age1" + "q".repeat(58);
  const recusa = (t) => { try { conferirComplementos(t); return false; } catch { return true; } };
  const bom = "drop trigger if exists a on auth.users; x\nselect cron.alter_job(cron.schedule('a'))\ndrop policy if exists p on storage.objects;";
  ok("complementos incompletos (papel sem visão das rotinas, dos gatilhos ou das políticas) reprovam o backup", !recusa(bom) && recusa("") && bom.split("\n").every((l) => recusa(bom.replace(l, ""))));
  ok("sem nada configurado: lista o que falta, só nomes", faltando({}).length === 3);
  ok("duas chaves públicas passam; uma inválida no meio reprova", destinatarios(`${AGE} ${AGE}`)?.length === 2 && destinatarios(`${AGE},age1x`) === null && destinatarios("") === null);
  ok("chave PRIVADA no lugar da pública é recusada", faltando({ BACKUP_DB_URL: "postgres://x", BACKUP_AGE_RECIPIENT: "AGE-SECRET-KEY-1ABC", BACKUP_RCLONE_REMOTE: "d:b" }).some((x) => /inválido/.test(x)));
  ok("configuração completa passa", faltando({ BACKUP_DB_URL: "postgresql://u:p@h/db", BACKUP_AGE_RECIPIENT: AGE, BACKUP_RCLONE_REMOTE: "d:b" }).length === 0);
  ok("Storage só com as 3 variáveis", !storageConfigurado({ BACKUP_S3_ENDPOINT: "x" }) && storageConfigurado({ BACKUP_S3_ENDPOINT: "x", BACKUP_S3_ACCESS_KEY_ID: "a", BACKUP_S3_SECRET_ACCESS_KEY: "b" }));
  const t0 = new Date("2026-12-23T15:07:00Z");
  ok("nome do objeto em UTC", nomeDoObjeto("db", t0, "dump.age") === "db/2026-12-23/1507.dump.age");
  ok("idade do mais novo", idadeDoMaisNovoMin([{ ModTime: "2026-12-23T14:00:00Z" }, { ModTime: "2026-12-23T13:00:00Z" }], t0) === 67 && idadeDoMaisNovoMin([], t0) === null);
  const L = [["2026-12-23/1400", "2026-12-23T14:00:00Z"], ["2026-12-20/1400", "2026-12-20T14:00:00Z"], ["2026-12-20/0000", "2026-12-20T00:00:00Z"], ["2026-12-19/0317", "2026-12-19T03:17:00Z"], ["2026-12-19/0417", "2026-12-19T04:17:00Z"], ["2026-11-01/0000", "2026-11-01T00:00:00Z"]].map(([p, m]) => ({ Path: `${p.split("/")[0]}/${p.split("/")[1]}.dump.age`, ModTime: m }));
  const ap = paraApagar(L, t0);
  ok("retenção: apaga horário velho (48 h) e diário com mais de 30 dias; mantém o recente e a primeira cópia do dia, mesmo sem a das 00h", ap.length === 3 && ap.includes("2026-12-19/0417.dump.age") && ap.some((x) => x.startsWith("2026-12-20/1400")) && ap.some((x) => x.startsWith("2026-11-01")));
  const d = mkdtempSync(join(tmpdir(), "bkt-"));
  try {
    const k = spawnSync("age-keygen", [], { encoding: "utf8" }); if (k.status !== 0) { console.log("SKIP age não instalado (o workflow instala)"); }
    else {
      const pub = /public key: (age1\S+)/.exec(k.stdout + k.stderr)?.[1]; const priv = /(AGE-SECRET-KEY-\S+)/.exec(k.stdout)?.[1];
      writeFileSync(join(d, "a.bin"), Buffer.from("dados-sensíveis-do-dump".repeat(50))); writeFileSync(join(d, "k.txt"), priv + "\n");
      cifrar(join(d, "a.bin"), join(d, "a.enc"), pub);
      ok("cifrado não contém o texto original", !readFileSync(join(d, "a.enc")).includes("dados-sensíveis"));
      run("age", ["-d", "-i", join(d, "k.txt"), "-o", join(d, "a.out"), join(d, "a.enc")]);
      ok("só a chave privada restaura (ida e volta idêntica)", sha(join(d, "a.bin")) === sha(join(d, "a.out")));
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
  console.log(`\n${total - bad}/${total} verificações passaram (autoteste, sem rede e sem segredos)`); return bad ? 1 : 0;
}
if (process.argv[1]?.endsWith("backup_horario.mjs")) process.exit(process.argv.includes("--selftest") ? selftest() : await executar(process.env).catch((e) => { console.log(`::error::Backup falhou: ${String(e.message ?? e).replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***")}`); return 1; }));
