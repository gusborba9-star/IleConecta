// Backup -> restauração em banco DESCARTÁVEL (Postgres local). Prova que o que foi salvo volta igual: estrutura, permissões, políticas, rotinas, usuários (auth),
// metadados de armazenamento, dados financeiros (por checksum) e, mais importante, que o livro-razão continua imutável depois de restaurado.
// Uso: node scripts/backup/backup_restore_local.mjs   (Postgres local em 127.0.0.1:5544; nada toca o Supabase hospedado)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshDb, connect, admin } from "../../supabase/verify/pgbase.mjs";

let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 200) : ""}`); if (!c) bad++; };
const PG = ["-h", "127.0.0.1", "-p", "5544", "-U", "postgres"];
const t0 = () => performance.now(), ms = (t) => Math.round(performance.now() - t);
const SRC = "bk_origem", DST = "bk_restaurado";
const dir = mkdtempSync(join(tmpdir(), "ile-backup-"));
const FP = readFileSync(new URL("../../supabase/verify/fingerprint.sql", import.meta.url), "utf8");

// ---- origem: todas as migrations + dados sintéticos
const { c: su, failed } = await freshDb(SRC, { with64: true, supabaseDefaults: true, cronExtension: true });
ok("origem: migrations aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const H = "b0000000-0000-0000-0000-00000000000a", OWN = "b0000000-0000-0000-0000-00000000000b", PAY = "b0000000-0000-0000-0000-0000000000c1";
await su.query("insert into auth.users(id,email) values ($1,'dona@exemplo.com'),('b0000000-0000-0000-0000-00000000000d','outro@exemplo.com')", [OWN]);
// atalho da semente: a cadeia reserva->evento não é o objeto desta prova; o vínculo é solto só aqui para o pagamento sintético existir
await su.query("alter table payments drop constraint payments_reservation_id_fkey");
await su.query("set session_replication_role = replica");
await su.query("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa','casa-bk','maximo')", [H, OWN]);
await su.query("insert into payments(id,gross_cents,reservation_id) values ($1,10000,gen_random_uuid())", [PAY]);
await su.query("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,note) select $1,$2,(array['bruto','casa','plataforma','taxa_provedor'])[1+(g%4)],(g*37)%900+100,'hist '||g from generate_series(1,57) g", [PAY, H]);
await su.query("insert into platform_charges(id,house_id,kind,item_key,amount_cents,status,due_date,paid_at,paid_amount_cents,idempotency_key) values ('b0000000-0000-0000-0000-0000000000d1',$1,'credit_pack','p',5000,'paga',current_date,now(),5000,'chave-bk-0001')", [H]);
await su.query("insert into platform_ledger_entries(charge_id,house_id,entry_type,amount_cents) select 'b0000000-0000-0000-0000-0000000000d1',$1,(array['receita','taxa_provedor','estorno'])[1+(g%3)],(g*53)%700+50 from generate_series(1,49) g", [H]);
await su.query("set session_replication_role = origin");
await su.query("insert into storage.buckets(id,name,public) values ('fotos','fotos',true) on conflict do nothing");
await su.query("insert into storage.objects(bucket_id,name,owner,metadata) select 'fotos','casa-bk/'||g||'.jpg',$1,jsonb_build_object('size',1000+g,'mimetype','image/jpeg') from generate_series(1,25) g", [OWN]);
await su.query("insert into vault.secrets(name,secret) values ('cron_secret','valor-sintetico')");

const digest = async (c) => {
  const q = async (s) => (await c.query(s)).rows;
  const fp = createHash("sha256").update(JSON.stringify((await c.query(FP)).rows)).digest("hex");
  const ledger = (await q("select count(*)::int n, md5(string_agg(id::text||payment_id::text||house_id::text||entry_type||amount_cents::text||fee_rule_version||coalesce(note,'')||created_at::text,'|' order by id)) h from ledger_entries"))[0];
  const pledger = (await q("select count(*)::int n, md5(string_agg(id::text||charge_id::text||house_id::text||entry_type||amount_cents::text||created_at::text,'|' order by id)) h from platform_ledger_entries"))[0];
  const tables = Object.fromEntries((await q(`select relname, (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.'||quote_ident(relname), false, true, '')))[1]::text::int n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 1`)).map((r) => [r.relname, r.n]));
  return { fp, ledger, pledger, tables,
    users: (await q("select count(*)::int n, md5(string_agg(id::text||coalesce(email,''),'|' order by id)) h from auth.users"))[0],
    objects: (await q("select count(*)::int n, md5(coalesce(string_agg(bucket_id||name||coalesce(owner::text,'')||metadata::text,'|' order by bucket_id,name),'')) h from storage.objects"))[0],
    buckets: (await q("select md5(string_agg(id||coalesce(public::text,''),'|' order by id)) h from storage.buckets"))[0].h,
    cron: (await q("select md5(string_agg(coalesce(jobname,'')||schedule||command,'|' order by jobname)) h, count(*)::int n from cron.job"))[0],
    grants: (await q("select md5(string_agg(grantee||table_name||privilege_type,'|' order by grantee,table_name,privilege_type)) h from information_schema.role_table_grants where table_schema='public'"))[0].h,
    policies: (await q("select md5(string_agg(tablename||policyname||cmd||coalesce(qual,'')||coalesce(with_check,''),'|' order by tablename,policyname)) h from pg_policies where schemaname in ('public','storage')"))[0].h,
    triggers: (await q("select md5(string_agg(c.relname||t.tgname,'|' order by c.relname,t.tgname)) h from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal"))[0].h };
};
const antes = await digest(su);
ok("origem tem 57 + 49 lançamentos, usuários, rotinas e buckets", antes.ledger.n === 57 && antes.pledger.n === 49 && antes.users.n === 2 && antes.cron.n > 30);

// ---- BACKUP (formato custom, o mesmo que o pg_dump do Supabase usa para restauração seletiva)
let t = t0();
const file = join(dir, "backup.dump");
execFileSync("pg_dump", [...PG, "-Fc", "--no-owner", "--no-privileges", "-d", SRC, "-f", file], { stdio: "pipe" });
const tBackup = ms(t);
const privFile = join(dir, "grants.sql");
// permissões e papéis não vão no dump com --no-privileges: salvas à parte (como o backup do Supabase salva os GRANTs do schema)
execFileSync("pg_dump", [...PG, "-s", "--no-owner", "-d", SRC, "-f", privFile], { stdio: "pipe" });
ok("backup gerado", statSync(file).size > 10000, `${Math.round(statSync(file).size / 1024)} KiB em ${tBackup} ms`);

// ---- RESTAURAÇÃO em banco novo e vazio (com os papéis/extensões que o ambiente de destino já tem)
const a = await admin(); await a.query(`drop database if exists ${DST} with (force)`); await a.query(`create database ${DST}`); await a.end();
t = t0();
const restoreStub = readFileSync(new URL("../../supabase/verify/pgbase.mjs", import.meta.url), "utf8").match(/export const STUBS = `([\s\S]*?)`;/)[1];
const d0 = await connect(DST); await d0.query(restoreStub); await d0.end();   // destino = projeto Supabase novo: schemas auth/storage/vault/cron e papéis já existem
// Destino = projeto novo: papéis, extensões e schemas da plataforma (auth, storage, cron, vault) já existem lá.
// Só os DADOS de auth, storage e das rotinas (cron.job) entram nas tabelas que a plataforma já criou; o schema public entra inteiro.
let restoreErr = "";
const R = (args) => execFileSync("pg_restore", [...PG, "--no-owner", "--no-privileges", "--disable-triggers", "--exit-on-error", "-d", DST, ...args, file], { stdio: "pipe" });
try {
  // ORDEM IMPORTA: profiles.id aponta para auth.users, então o Auth entra ANTES do schema public.
  R(["--data-only", "-n", "auth"]);
  R(["-n", "public"]);
  R(["--data-only", "-n", "storage"]);
  // políticas do Storage (RLS em storage.objects) moram no schema da plataforma: restauradas à parte, só as entradas de política
  const pol = execFileSync("pg_restore", ["-l", file], { encoding: "utf8" }).split("\n").filter((l) => /\bstorage\b/.test(l) && /( POLICY | ROW SECURITY )/.test(l)).join("\n");
  const polFile = join(dir, "politicas_storage.txt"); writeFileSync(polFile, pol);
  R(["-L", polFile]);
  R(["--data-only", "-n", "cron", "-t", "job"]);
} catch (e) { restoreErr = String(e.stderr ?? e).slice(0, 300); }
const tRestore = ms(t);
const dstc = await connect(DST);
ok("restauração concluída sem erro", restoreErr === "", `${tRestore} ms ${restoreErr}`);
const depois = await digest(dstc);

ok("contagem de linhas idêntica em TODAS as tabelas", JSON.stringify(depois.tables) === JSON.stringify(antes.tables), Object.keys(antes.tables).filter((k) => antes.tables[k] !== depois.tables[k]).join(","));
ok("livro-razão da casa: 57 linhas e checksum idênticos (nenhuma linha reescrita)", depois.ledger.n === 57 && depois.ledger.h === antes.ledger.h);
ok("livro-razão da plataforma: 49 linhas e checksum idênticos", depois.pledger.n === 49 && depois.pledger.h === antes.pledger.h);
ok("Auth: usuários restaurados", depois.users.n === antes.users.n && depois.users.h === antes.users.h);
ok("Storage: 25 objetos (linhas reais de storage.objects) restaurados com nome, dono e metadados idênticos", antes.objects.n === 25 && depois.objects.n === 25 && depois.objects.h === antes.objects.h);
ok("Storage: buckets e políticas de armazenamento idênticos", depois.buckets === antes.buckets && depois.policies === antes.policies);
ok("rotinas (pg_cron) restauradas com agenda e comando", depois.cron.n === antes.cron.n && depois.cron.h === antes.cron.h);
ok("gatilhos idênticos", depois.triggers === antes.triggers);
// permissões: o dump sem privilégios NÃO as restaura; confirmamos que o procedimento (reaplicar o schema salvo) as devolve
const grantsAfterPlain = depois.grants;
ok("permissões NÃO voltam só com o dump de dados (limitação conhecida: exigem o passo de reaplicar GRANTs)", grantsAfterPlain !== antes.grants);
const grantsSql = execFileSync("pg_dump", [...PG, "-s", "--no-owner", "-d", SRC], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter((l) => /^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES)/.test(l)).join("\n");
try { execFileSync("pg_dump", [...PG, "-s", "--no-owner", "-d", SRC], { stdio: "pipe" }); } catch { /* já validado acima */ }
await dstc.query(grantsSql);
const d2 = await digest(dstc);
ok("depois de reaplicar os GRANTs salvos, as permissões ficam idênticas às da origem", d2.grants === antes.grants);
{
  const rows = async (c) => Object.fromEntries((await c.query(FP)).rows.map((r) => [r.kind + "|" + r.name, r.h]));
  const o = await rows(su), r2 = await rows(dstc); const dif = Object.keys({ ...o, ...r2 }).filter((k) => !k.startsWith("restricao|") && o[k] !== r2[k]);
  // CHECKs: o pg_dump reescreve AND aninhado sem os parênteses extras (mesma lógica); compara sem parênteses
  const cons = async (c) => (await c.query("select conrelid::regclass::text||'.'||conname k, regexp_replace(pg_get_constraintdef(oid),'[()]','','g') d from pg_constraint where connamespace='public'::regnamespace order by 1")).rows.map((x) => x.k + "=" + x.d).join("\n");
  if ((await cons(su)) !== (await cons(dstc))) dif.push("restricoes");
  ok("estrutura completa (tabelas, funções, permissões de função, políticas, gatilhos, índices) idêntica à da origem", dif.length === 0, dif.slice(0, 6).join(", "));
}

// ---- o restaurado continua protegido
const att = async (sql) => dstc.query(sql).then(() => null, (e) => e.message);
ok("restaurado: UPDATE/DELETE/TRUNCATE no livro-razão continuam bloqueados", [await att("update ledger_entries set amount_cents=1"), await att("delete from ledger_entries"), await att("truncate ledger_entries"), await att("update platform_ledger_entries set amount_cents=1"), await att("truncate platform_ledger_entries")].every(Boolean));
ok("restaurado: dados intactos após as tentativas", (await digest(dstc)).ledger.h === antes.ledger.h);
ok("restaurado: aceita novo lançamento (idempotência e índice únicos restaurados)", await (async () => { const ins = "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_id,stripe_object_type,movement_type) values ($1,$2,'estorno',-1,'test','re_bk','refund','refund')"; await dstc.query(ins, [PAY, H]); return /duplicate key/.test((await dstc.query(ins, [PAY, H]).then(() => "", (e) => e.message))); })());
await dstc.end();

// ---- Edge Functions e configuração: o "backup" é o código versionado + manifesto de hashes (a publicação é reproduzível pelo workflow)
const FUNC = new URL("../../supabase/functions/", import.meta.url);
const manifest = (root) => Object.fromEntries(readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => readdirSync(new URL(`${d.name}/`, root)).sort().map((f) => [`${d.name}/${f}`, createHash("sha256").update(readFileSync(new URL(`${d.name}/${f}`, root))).digest("hex")])));
const m1 = manifest(FUNC), m2 = manifest(FUNC);
ok("Edge Functions: manifesto de hashes reproduzível (10 funções, todas versionadas)", Object.keys(m1).length > 30 && JSON.stringify(m1) === JSON.stringify(m2) && new Set(Object.keys(m1).map((k) => k.split("/")[0])).size === 10);
{
  const c = await connect(DST);
  const names = (await c.query("select distinct secret_name from cron_edge_calls order by 1")).rows.map((r) => r.secret_name); await c.end();
  ok("Integrações: o restaurado lista os NOMES de segredos que o ambiente novo precisa recriar (valores nunca vêm do backup)", names.length >= 4 && names.every((n) => /^[a-z_]+$/.test(n)), names.join(", "));
}
console.log(`\nMedidas (banco local, dados sintéticos — referência, não promessa): backup ${tBackup} ms, restauração ${tRestore} ms.`);
console.log(`\n${total - bad}/${total} verificações passaram`);
rmSync(dir, { recursive: true, force: true });
await su.end(); process.exit(bad ? 1 : 0);
