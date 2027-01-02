// Verificação LOCAL da 0262 (aceite do aviso de quem está na sala de espera). Uso: node supabase/verify/verify_0262.mjs (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs"; import { freshDb } from "./pgbase.mjs";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; console.log(`${c ? "PASS" : "FAIL"} ${t}${d !== "" && !c ? ` — ${JSON.stringify(d).slice(0, 600)}` : ""}`); if (!c) bad++; };
const rd = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const { c, failed } = await freshDb("vf0262", { with64: true, supabaseDefaults: true, cronExtension: true, max: 261 }); ok("banco até a 0261", !failed.filter((f) => !f.startsWith("0068")).length, failed);
const um = async (s, p) => (await c.query(s, p)).rows[0], def = () => um("select md5(pg_get_functiondef(oid)) m, proacl::text a from pg_proc where oid='public.video_ack(uuid,text)'::regprocedure");
const id = (x) => `e0262000-0000-4000-8000-${String(x).padStart(12, "0")}`, [DONO, ANA, FORA, CASA, ESP, CEDO, LIVRE] = [1, 2, 3, 10, 20, 21, 22].map(id);
await c.query("set session_replication_role = replica");
for (const u of [DONO, ANA, FORA]) { await c.query("insert into auth.users(id,email) values ($1,$2)", [u, `${u}@x.com`]); await c.query("insert into profiles(id,account_type,display_name) values ($1,'cliente','Pessoa') on conflict do nothing", [u]); }
await c.query("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa','casa-0262','plus')", [CASA, DONO]);
await c.query("insert into house_members(house_id,user_id,display_name,monthly_cents,due_day,start_month) values ($1,$2,'Ana',0,10,date_trunc('month',now())::date)", [CASA, ANA]);
await c.query("update platform_settings set value = value || '{\"state\":\"on\",\"provider\":\"livekit\"}' where key='video'");
for (const [m, ini, esp] of [[ESP, "now()", true], [CEDO, "now()+interval '2 hours'", true], [LIVRE, "now()", false]]) await c.query(`insert into video_meetings(id,house_id,created_by,kind,title,starts_at,duration_min,status,provider,room_name,max_participants,invite_all,waiting_room) values ($1,$2,$3,'reuniao','R',${ini},30,'agendada','livekit',$1::uuid::text,10,true,$4)`, [m, CASA, DONO, esp]);
await c.query("set session_replication_role = origin");
const como = async (u, s, p) => { await c.query("begin"); try { await c.query("select set_config('test.uid',$1,true), set_config('test.role','authenticated',true)", [u ?? ""]); await c.query("set local role authenticated"); const r = (await c.query(s, p)).rows[0]; await c.query("commit"); return r; } catch (e) { await c.query("rollback"); return { erro: e.code }; } };
const aceitar = (u, m) => como(u, "select video_ack($1,'v1')", [m]), tem = async (u, m) => (await um("select count(*)::int n from video_acks where user_id=$1 and meeting_id=$2", [u, m])).n === 1, entra = async (u, m) => (await como(u, "select video_join_check($1) j", [m])).j;
ok("cenário: sem espera o convidado aceita; com espera a entrada responde 'espera'", !(await aceitar(ANA, LIVRE)).erro && (await entra(ANA, ESP)).reason === "espera", await entra(ANA, ESP));
const antes = await def(); ok("o defeito existe antes da 0262: convidado na espera não consegue aceitar", (await aceitar(ANA, ESP)).erro === "42501" && !(await tem(ANA, ESP)));
const M = rd("../migrations/0262_aceite_na_sala_de_espera.sql"); await c.query(M); await c.query(M); ok("aplica e reaplica; permissões iguais", (await def()).a === antes.a);
ok("convidado na espera aceita e fica registrado", !(await aceitar(ANA, ESP)).erro && (await tem(ANA, ESP)));
ok("o aceite não dá entrada: continua na espera", (await entra(ANA, ESP)).reason === "espera");
ok("quem não foi convidado continua recusado, com e sem espera", (await aceitar(FORA, ESP)).erro === "42501" && (await aceitar(FORA, LIVRE)).erro === "42501" && !(await tem(FORA, ESP)));
ok("antes da hora continua recusado", (await aceitar(ANA, CEDO)).erro === "42501" && (await entra(ANA, CEDO)).reason === "cedo"); ok("sem sessão continua recusado", (await aceitar(null, ESP)).erro === "42501");
await c.query("delete from video_acks"); await c.query("insert into video_waiting(meeting_id,user_id,status) values ($1,$2,'negado')", [ESP, ANA]); ok("entrada negada continua recusada", (await aceitar(ANA, ESP)).erro === "42501");
await c.query("update video_waiting set status='admitido'"); ok("liberado aceita, como antes", !(await aceitar(ANA, ESP)).erro); await c.query("insert into video_removed(meeting_id,user_id,removed_by) values ($1,$2,$3)", [ESP, ANA, DONO]); ok("retirado da reunião continua recusado", (await aceitar(ANA, ESP)).erro === "42501"); ok("a casa aceita, como antes", !(await aceitar(DONO, ESP)).erro);
await c.query(rd("../rollback/0262_rollback.sql")); const v = await def(); ok("a reversão devolve a função exata", v.m === antes.m && v.a === antes.a, [antes, v]);
await c.end(); console.log(`verify_0262: ${bad ? `${bad} FALHA(S)` : `${n}/${n} ok`}`); process.exit(bad ? 1 : 0);
