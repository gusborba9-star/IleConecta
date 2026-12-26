// Varre, no banco LOCAL "carga", TODA leitura que o app faz: cada função só-leitura chamada em src/ e cada tabela lida direto, como cliente, dono da maior casa e administração. Mostra o que passa do limite.
// Uso: node scripts/carga/varrer.mjs [limite_ms=100]
import { readFileSync, readdirSync } from "node:fs";
import { connect } from "../../supabase/verify/pgbase.mjs";
const LIM = Number(process.argv[2] ?? 100), su = await connect("carga"), um = async (q, p) => (await su.query(q, p)).rows[0];
const src = readdirSync("src", { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(`src/${f}`, "utf8")).join("\n");
const nomes = [...new Set([...src.matchAll(/rpc\(\s*["'`]([a-z0-9_]+)["'`]/g)].map((m) => m[1]))], tabelas = [...new Set([...src.matchAll(/\.from\(\s*["']([a-z0-9_]+)["']/g)].map((m) => m[1]))];
const casa = await um("select h.id hid, h.owner_id oid from houses h join house_members m on m.house_id=h.id group by 1,2 order by count(*) desc limit 1");
const cli = (await um("select user_id id from conversation_members c join profiles p on p.id=c.user_id and p.account_type='cliente' group by 1 order by count(*) desc limit 1")).id, adm = (await um("select id from profiles where account_type='cliente' and id<>$1 limit 1", [cli])).id;
await su.query("insert into admins(user_id) values ($1) on conflict do nothing", [adm]); await su.query("update houses set plan='maximo' where id=$1", [casa.hid]).catch(() => {});
const conv = (await um("select conversation_id id from conversation_members where user_id=$1 limit 1", [cli])).id, post = (await um("select id from posts order by created_at desc limit 1")).id, ev = (await um("select id from events where house_id=$1 limit 1", [casa.hid]))?.id;
const fn = (await su.query("select p.proname n, p.provolatile v, p.pronargs - p.pronargdefaults obrig, coalesce(p.proargnames[1:p.pronargs],'{}') a, array(select format_type(t,null) from unnest(p.proargtypes) t) t from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.proname = any($1)", [nomes])).rows;
const palpite = (a, t) => (/uuid\[\]/.test(t) ? [post] : t === "uuid" ? (/conv/.test(a) ? conv : /post/.test(a) ? post : /event/.test(a) ? ev : /user|member|client/.test(a) ? cli : casa.hid) : /int|numeric/.test(t) ? 30 : t === "date" ? "2026-12-01" : /timestamp/.test(t) ? null : t === "boolean" ? true : t === "jsonb" ? "{}" : null);
const r = [], roda = async (quem, uid, nome, sql, p) => { const c = await connect("carga"); try { await c.query("select set_config('test.uid',$1,false), set_config('test.role','authenticated',false)", [uid]); await c.query("set statement_timeout='20s'; set role authenticated"); const t = []; let kb = 0; for (let i = 0; i < 4; i++) { const a = performance.now(); const x = await c.query(sql, p); t.push(performance.now() - a); kb = Math.round(JSON.stringify(x.rows).length / 1024); } r.push({ quem, nome, ms: Math.round(t.slice(1).sort((a, b) => a - b)[1]), kb }); } catch (e) { r.push({ quem, nome, erro: e.message.slice(0, 90) }); } finally { await c.end(); } };
for (const [quem, uid] of [["cliente", cli], ["casa", casa.oid], ["admin", adm]]) {
  for (const f of fn.filter((x) => x.v === "s")) await roda(quem, uid, `${f.n}()`, `select * from public.${f.n}(${f.a.slice(0, f.obrig).map((_, i) => `$${i + 1}::${f.t[i]}`).join(",")})`, f.a.slice(0, f.obrig).map((a, i) => palpite(a, f.t[i])));
  for (const t of tabelas) await roda(quem, uid, t, `select count(*) from public."${t}"`, []);   // pior caso: a regra de acesso em todas as linhas
}
const lentas = r.filter((x) => x.ms >= LIM || x.kb >= 300).sort((a, b) => b.ms - a.ms), seg = r.filter((x) => /timeout/.test(x.erro ?? ""));
for (const x of [...seg, ...lentas]) console.log(`${x.quem.padEnd(8)} ${x.nome.padEnd(38)} ${x.erro ?? `${x.ms} ms  ${x.kb} KB`}`);
console.log(`\n${r.length} leituras (${fn.filter((x) => x.v === "s").length} funções, ${tabelas.length} tabelas, 3 papéis): ${lentas.length} acima de ${LIM} ms ou 300 KB; ${r.filter((x) => x.erro).length} recusadas (sem direito ou sem dado)`); await su.end();
