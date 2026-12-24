// Restaura o backup num projeto Supabase NOVO E VAZIO, na ordem que funciona, como o papel `postgres` (sem superusuário, igual ao hospedado).
// Ensaiado de ponta a ponta contra a pilha real do Supabase em .github/workflows/validacao-integrada.yml (dados sintéticos).
// Por que não basta um pg_restore:
//  1) auth.users entra ANTES do public (chaves estrangeiras) e só com as tabelas de identidade: sessões antigas não voltam (todos entram de novo);
//  2) o projeto novo concede privilégios PADRÃO a anon/authenticated em todo objeto criado: sem suspendê-los, tabelas fechadas renasceriam abertas;
//  3) gatilhos em auth.users, políticas do Storage, publicação do Realtime, privilégios padrão endurecidos, rotinas e histórico de migrations não vêm no dump (complementos.sql);
//  4) os ARQUIVOS são reenviados pela API S3 (que cria a linha em storage.objects com a versão nova); do dump voltam só dono, metadados e datas.
// Uso:  RESTAURAR_DB_URL=postgresql://… node scripts/backup/restaurar_projeto.mjs <db.dump> <complementos.sql> banco
//       (reenviar os arquivos: storage_bytes.mjs restaurar)
//       RESTAURAR_DB_URL=postgresql://… node scripts/backup/restaurar_projeto.mjs <db.dump> <complementos.sql> donos
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PRODUCAO = "filsjhnfrpnqukedlkhf";
/** Nunca restaura por cima da produção. */
export function alvoPermitido(url) {
  return /^postgres(ql)?:\/\//.test(String(url ?? "")) && !String(url).includes(PRODUCAO);
}
/** Entradas do índice do dump que o destino já tem ou que não podem ser aplicadas por `postgres`. */
export function filtrarIndice(txt) {
  return txt.split("\n").filter((l) => l && !l.startsWith(";") && !/ (SCHEMA|ACL|COMMENT) - (SCHEMA )?public /.test(l) && !/ DEFAULT ACL /.test(l)).join("\n") + "\n";
}
const limpo = (s) => String(s ?? "").replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***");
function run(cmd, args, input) {
  const r = spawnSync(cmd, args, { input, encoding: "utf8", maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new Error(`${cmd} falhou: ${limpo(r.error?.message ?? r.stderr).slice(-900)}`);
  return r.stdout;
}
const PAPEIS = "anon, authenticated, service_role";
const TIPOS = ["tables", "sequences", "functions"];

export function restaurarBanco({ url, dump, complementos }) {
  const psql = (sql, ...a) => run("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...a, "-d", url], sql);
  const comp = readFileSync(complementos, "utf8");
  const n = Number(psql("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')").trim());
  if (n > 0) throw new Error(`O schema public do destino já tem ${n} tabela(s): só se restaura em projeto novo e vazio.`);
  if (Number(psql("select count(*) from auth.users").trim()) > 0) throw new Error("O destino já tem usuários: só se restaura em projeto novo e vazio.");
  const dir = mkdtempSync(join(tmpdir(), "rest-"));
  try {
    const linhas = comp.split("\n");
    psql(linhas.filter((l) => l.startsWith("create extension")).join("\n"));
    // 1) identidades (sem gatilhos: os do projeto ainda não existem; os da plataforma ficam suspensos)
    const auth = run("pg_restore", ["--data-only", "--no-owner", "-n", "auth", "-t", "users", "-t", "identities", "-t", "mfa_factors", "-f", "-", dump]);
    psql(`set session_replication_role = replica;\n${auth}`, "-1");
    // 2) public, com os privilégios padrão do projeto novo suspensos (guardados e devolvidos no fim)
    const padrao = psql(`select format('alter default privileges for role postgres in schema public grant %s on %s to %I;', string_agg(a.privilege_type, ', '),
        case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' else 'functions' end, a.grantee::regrole::text)
      from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
      where n.nspname = 'public' and d.defaclrole = 'postgres'::regrole and d.defaclobjtype in ('r','S','f') and a.grantee <> 0 and a.grantee::regrole::text in ('anon','authenticated','service_role')
      group by d.defaclobjtype, a.grantee`);
    psql(TIPOS.map((t) => `alter default privileges for role postgres in schema public revoke all on ${t} from ${PAPEIS};`).join("\n"));
    try {
      const lista = join(dir, "indice.txt"); writeFileSync(lista, filtrarIndice(run("pg_restore", ["-l", "-n", "public", dump])));
      const sql = run("pg_restore", ["--no-owner", "-L", lista, "-f", "-", dump]);
      psql(sql, "-1");
    } finally { if (padrao.trim()) psql(padrao); }
    // 3) buckets (configuração); os objetos chegam pela API S3
    const b = run("pg_restore", ["--data-only", "--no-owner", "-n", "storage", "-t", "buckets", "-f", "-", dump]);
    psql(`set session_replication_role = replica;\n${b}`, "-1");
    // 4) complementos: gatilhos em auth, políticas do Storage, Realtime, privilégios padrão, rotinas (desligadas), histórico
    psql(`create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);\n`
      + linhas.filter((l) => !l.startsWith("create extension")).join("\n"), "-1");
    return { segredosARecriar: linhas.filter((l) => l.startsWith("-- recriar no cofre")).map((l) => l.split(": ").at(-1)) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Depois de reenviar os arquivos: devolve dono, metadados e datas (a `version` e o id são os do envio novo). Acusa o que faltar. */
export function restaurarDonos({ url, dump }) {
  const bruto = run("pg_restore", ["--data-only", "--no-owner", "-n", "storage", "-t", "objects", "-f", "-", dump]);
  if (!/COPY storage\.objects /.test(bruto)) throw new Error("O dump não tem storage.objects.");
  const sql = `create temp table _obj (like storage.objects);\n${bruto.replace("COPY storage.objects ", "COPY pg_temp._obj ").replace(/^SELECT pg_catalog\.set_config\('search_path'.*$/m, "")}
set session_replication_role = replica;
update storage.objects o set owner = x.owner, owner_id = x.owner_id, user_metadata = x.user_metadata, created_at = x.created_at, updated_at = x.updated_at
  from pg_temp._obj x where x.bucket_id = o.bucket_id and x.name = o.name;
select 'faltam=' || (select count(*) from pg_temp._obj x where not exists (select 1 from storage.objects o where o.bucket_id = x.bucket_id and o.name = x.name)) || ' total=' || (select count(*) from pg_temp._obj);`;
  const out = run("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-1", "-d", url], sql).trim().split("\n").at(-1);
  const m = /faltam=(\d+) total=(\d+)/.exec(out);
  return { faltam: Number(m[1]), total: Number(m[2]) };
}

if (process.argv[1]?.endsWith("restaurar_projeto.mjs")) {
  const [, , dump, complementos, fase] = process.argv, url = process.env.RESTAURAR_DB_URL;
  try {
    if (!dump || !complementos || !["banco", "donos"].includes(fase)) throw new Error("uso: restaurar_projeto.mjs <db.dump> <complementos.sql> banco|donos (RESTAURAR_DB_URL no ambiente)");
    if (!alvoPermitido(url)) throw new Error("Destino recusado: RESTAURAR_DB_URL ausente, inválida ou do projeto de produção.");
    const r = fase === "banco" ? restaurarBanco({ url, dump, complementos }) : restaurarDonos({ url, dump });
    console.log(JSON.stringify(r)); process.exit(r.faltam ? 1 : 0);
  } catch (e) { console.log(`::error::${limpo(e.message).slice(0, 900)}`); process.exit(1); }
}
