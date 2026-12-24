import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
const CONN = { host: "127.0.0.1", port: 5544, user: "postgres" };
const MIG = new URL("../migrations/", import.meta.url).pathname;
export const STUBS = `
create extension if not exists pgcrypto; create extension if not exists "uuid-ossp"; create extension if not exists btree_gist; create extension if not exists pg_trgm;
create schema if not exists auth; create schema if not exists storage; create schema if not exists extensions; create schema if not exists vault; create schema if not exists cron; create schema if not exists net;
create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
  if not exists (select 1 from pg_roles where rolname='supabase_admin') then create role supabase_admin; end if;
  if not exists (select 1 from pg_roles where rolname='supabase_auth_admin') then create role supabase_auth_admin; end if;
end $$;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', encrypted_password text, created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true),''),'anon') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create function extensions.gen_random_bytes(n integer) returns bytea language sql as $$ select public.gen_random_bytes(n) $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name,'/') $$;
create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text, active boolean default true);
create function cron.schedule(a text, b text, c text) returns bigint language plpgsql as $$ declare v bigint; begin if not exists (select 1 from pg_extension where extname = 'pg_cron') then return 1; end if; delete from cron.job where jobname = a; insert into cron.job(jobname,schedule,command) values (a,b,c) returning jobid into v; return v; end $$;
create function cron.schedule(a text, b text) returns bigint language plpgsql as $$ declare v bigint; begin if not exists (select 1 from pg_extension where extname = 'pg_cron') then return 1; end if; insert into cron.job(jobname,schedule,command) values (null,a,b) returning jobid into v; return v; end $$;
create function cron.unschedule(a text) returns boolean language plpgsql as $$ begin if not exists (select 1 from pg_extension where extname = 'pg_cron') then return true; end if; delete from cron.job where jobname = a; return found; end $$;
create function cron.unschedule(a bigint) returns boolean language plpgsql as $$ begin if not exists (select 1 from pg_extension where extname = 'pg_cron') then return true; end if; delete from cron.job where jobid = a; return found; end $$;
create table vault.secrets (id uuid default gen_random_uuid(), name text, secret text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(s text, n text default null, d text default null) returns uuid language sql as $$ select gen_random_uuid() $$;
create table net._http_response (id bigint primary key, status_code int, content_type text, headers jsonb, content text, timed_out boolean, error_msg text, created timestamptz default now());
create function net.http_post(url text, body jsonb default null, headers jsonb default null) returns bigint language sql as $$ select 1::bigint $$;
`;
export async function admin() { const c = new pg.Client({ ...CONN, database: "postgres" }); await c.connect(); return c; }
export async function connect(db) { const c = new pg.Client({ ...CONN, database: db }); await c.connect(); await c.query("select set_config('test.role','service_role',false)"); return c; }
export async function freshDb(name, { with64 = false, vaultSecret = null, max = Infinity, supabaseDefaults = false, cronExtension = false } = {}) {
  const a = await admin();
  await a.query(`drop database if exists ${name} with (force)`); await a.query(`create database ${name}`); await a.end();
  const c = await connect(name);
  await c.query(STUBS);
  // Registra pg_cron no catálogo (só superusuário local) para que as migrations que agendam sob `if exists (pg_extension pg_cron)` realmente agendem no stub.
  if (cronExtension) await c.query("insert into pg_extension(oid,extname,extowner,extnamespace,extrelocatable,extversion) values (900001,'pg_cron',10,11,false,'1.6')");
  // Privilégios padrão do Supabase no schema public (todo objeto novo nasce acessível a anon/authenticated/service_role; as migrations revogam o que for preciso).
  if (supabaseDefaults) await c.query("alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant all on functions to anon, authenticated, service_role; alter default privileges in schema public grant all on sequences to anon, authenticated, service_role");
  // Vault simulado do harness (vault.secrets -> view decrypted_secrets): permite exercitar a função REAL da migration 0065, sem stub.
  if (vaultSecret) await c.query(`insert into vault.secrets(name, secret) values ('cron_secret', '${vaultSecret}')`);
  const failed = [];
  for (const f of readdirSync(MIG).filter((f) => f.endsWith(".sql") && (with64 || !f.startsWith("0064")) && Number(f.slice(0, 4)) <= max).sort()) {
    let sql = readFileSync(MIG + f, "utf8").replace(/create extension[^;]*(pg_cron|pg_net|supabase_vault)[^;]*;/gi, "");
    try { await c.query(sql); } catch (e) { failed.push(`${f}: ${e.message.slice(0, 120)}`); }
  }
  return { c, failed };
}
export const sql64 = () => readFileSync(MIG + "0064_payment_provider_decoupling.sql", "utf8");
