// Verificação LOCAL da 0261 (uma conversa só por par, com pedidos simultâneos de verdade). Uso: node supabase/verify/verify_0261.mjs (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs"; import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; console.log(`${c ? "PASS" : "FAIL"} ${t}${d !== "" && !c ? ` — ${JSON.stringify(d).slice(0, 600)}` : ""}`); if (!c) bad++; };
const rd = (p) => readFileSync(new URL(p, import.meta.url), "utf8"), DB = "vf0261";
const { c, failed } = await freshDb(DB, { with64: true, supabaseDefaults: true, cronExtension: true, max: 260 }); ok("banco até a 0260", !failed.filter((f) => !f.startsWith("0068")).length, failed);
const um = async (s, p) => (await c.query(s, p)).rows[0], def = () => um("select md5(pg_get_functiondef(oid)) m, proacl::text a from pg_proc where oid='public.open_conversation(uuid)'::regprocedure");
const id = (x) => `e0261000-0000-4000-8000-${String(x).padStart(12, "0")}`, PARES = 25;
await c.query("set session_replication_role = replica");
for (let i = 1; i <= 2 * PARES + 2; i++) { await c.query("insert into auth.users(id,email) values ($1,$2)", [id(i), `p${i}@x.com`]); await c.query("insert into profiles(id,account_type,display_name) values ($1,'cliente','Pessoa') on conflict do nothing", [id(i)]); }
await c.query("set session_replication_role = origin");
const con = await Promise.all(Array.from({ length: 8 }, async () => { const x = await connect(DB); await x.query("set role authenticated"); return x; }));
const abrir = async (x, eu, outro) => { await x.query("select set_config('test.uid',$1,false), set_config('test.role','authenticated',false)", [eu]); return (await x.query("select public.open_conversation($1) c", [outro])).rows[0].c; };
/** 8 conexões ao mesmo tempo no mesmo par, metade de cada lado; devolve quantos pares ficaram com mais de uma conversa. */
const corrida = async () => { await c.query("delete from conversations"); let rep = 0; for (let p = 0; p < PARES; p++) { const a = id(2 * p + 1), b = id(2 * p + 2), r = await Promise.all(con.map((x, i) => (i % 2 ? abrir(x, a, b) : abrir(x, b, a)))); if (new Set(r).size > 1) rep++; } return rep; };
const antes = await def(), rep0 = await corrida(); ok("o defeito existe antes da 0261 (pares com conversa repetida)", rep0 > 0, rep0);
const M = rd("../migrations/0261_uma_conversa_por_par.sql"); await c.query(M); await c.query(M); ok("aplica e reaplica; permissões iguais", (await def()).a === antes.a);
ok("simultâneos dos dois lados: uma conversa por par, em todos", (await corrida()) === 0); ok("e uma linha só por par no banco", (await um("select count(*)::int n from conversations")).n === PARES); ok("cada conversa com exatamente 2 pessoas", (await um("select count(*)::int n from conversation_members")).n === 2 * PARES);
// repetidas que já existissem: os dois lados caem na da mensagem mais recente, e nada some
const A = id(1), B = id(2), [x] = con, velha = await abrir(x, A, B), nova = (await um("insert into conversations default values returning id")).id; await c.query("insert into conversation_members values ($1,$2),($1,$3)", [nova, A, B]);
ok("sem mensagem em nenhuma: os dois lados na mais antiga", (await abrir(x, A, B)) === velha && (await abrir(x, B, A)) === velha);
await c.query("set session_replication_role = replica"); await c.query("insert into messages(conversation_id,sender_id,text,created_at) values ($1,$3,'antiga',now()-interval '1 day'),($2,$3,'recente',now())", [velha, nova, A]); await c.query("set session_replication_role = origin");
ok("com mensagens: os dois lados na de conversa mais recente", (await abrir(x, A, B)) === nova && (await abrir(x, B, A)) === nova); ok("nada foi apagado", (await um("select count(*)::int n from messages")).n === 2);
// recusas de sempre
const erro = (p) => p.then(() => "", (e) => e.message); ok("consigo mesmo, pessoa inexistente e sem sessão: recusa", /inválida/.test(await erro(abrir(x, A, A))) && /não encontrada/.test(await erro(abrir(x, A, id(999)))) && /Entre na sua conta/.test(await erro(abrir(x, "", B))));
// limite de 100 conversas sem mensagem continua valendo
const Z = id(2 * PARES + 1), W = id(2 * PARES + 2); await c.query("set session_replication_role = replica"); await c.query("with n as (insert into conversations select gen_random_uuid(), now() from generate_series(1,100) returning id) insert into conversation_members select id, $1 from n", [Z]); await c.query("set session_replication_role = origin");
ok("100 conversas vazias: não abre outra", /muitas conversas/.test(await erro(abrir(x, Z, W))));
await c.query(rd("../rollback/0261_rollback.sql")); const v = await def(); ok("a reversão devolve a função exata", v.m === antes.m && v.a === antes.a, [antes, v]);
await Promise.all(con.map((k) => k.end())); await c.end(); console.log(`verify_0261: ${bad ? `${bad} FALHA(S)` : `${n}/${n} ok`}`); process.exit(bad ? 1 : 0);
