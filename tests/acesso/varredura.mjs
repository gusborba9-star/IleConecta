// Varredura de acesso alheio: chama TODA função do banco que uma pessoa logada (ou visitante) alcança pela API, com identificadores de OUTRAS pessoas, sobre os dados deixados pelas jornadas.
// Reprova se um intruso: (1) lê texto privado de outra pessoa, (2) grava em tabela fora da lista justificada, (3) lê, altera ou apaga direto pelas tabelas.
// Também reprova função que a varredura não conseguiu exercitar: nada passa em silêncio. Uso (depois das jornadas): node tests/acesso/varredura.mjs [--detalhe]
import pg from "pg";
import { ESCREVE, LE, NAO_ALCANCA, ARGS } from "./justificados.mjs";
const base = { host: "127.0.0.1", port: 5544, user: "postgres" }, ORIGEM = process.env.BANCO ?? "jornadas", BANCO = "acesso_alheio", DET = process.argv.includes("--detalhe");
const adm = new pg.Client({ ...base, database: "postgres" }); await adm.connect();
await adm.query(`drop database if exists ${BANCO} with (force)`); await adm.query("select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()", [ORIGEM]); await adm.query(`create database ${BANCO} template ${ORIGEM}`);
const c = new pg.Client({ ...base, database: BANCO }); await c.connect(); c.on("notice", () => {});
const q = async (s, p) => (await c.query(s, p)).rows; let ruim = 0, n = 0; const ok = (t, v, d = "") => { n++; if (!v) ruim++; console.log(`${v ? "PASS" : "FAIL"} ${t}${v || !d ? "" : `\n     ${(Array.isArray(d) ? d : [d]).slice(0, 60).join("\n     ")}`}`); };

// ---------- marca o que é privado
const PUBLICAS = new Set("legal_consents houses profiles posts post_comments services events stories moment_comments reviews house_calendar_items music_tracks platform_settings public_settings legal_docs legal_documents docs campaigns".split(" "));
const tabelas = (await q("select c.relname t, exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='id' and a.atttypid='uuid'::regtype) tem_id from pg_class c where relnamespace='public'::regnamespace and relkind='r' order by 1"));
await q("set session_replication_role=replica"); let marcadas = 0;
for (const { t } of tabelas) { if (PUBLICAS.has(t)) continue;
  for (const { a } of await q("select attname a from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped and atttypid in ('text'::regtype,'varchar'::regtype) and attgenerated=''", [`public.${t}`])) {
    await q("savepoint x").catch(() => {}); await c.query(`update public.${t} set ${a} = 'CANARIO:${t}.${a} ' || ${a} where ${a} is not null and length(${a}) > 0`).then((r) => { marcadas += r.rowCount; }, () => {}); } }
await q("set session_replication_role=origin"); ok("há dado privado marcado para a varredura", marcadas > 300, `${marcadas}`);
// ---------- intrusos
const novo = async (tipo, nome) => { const { id } = (await q("insert into auth.users(id,email,raw_user_meta_data) values (gen_random_uuid(),$1,$2) returning id", [`${nome}@intruso.test`, JSON.stringify({ account_type: tipo, display_name: nome, city: "Natal", state: "RN", category: tipo === "casa" ? "Umbanda" : "" })]))[0]; await q("insert into profiles(id,account_type,display_name,city) values ($1,$2,$3,'Natal') on conflict (id) do nothing", [id, tipo, nome]); return id; };
const intrusos = { cliente: await novo("cliente", "intruso"), casa: await novo("casa", "intrusa") };
await q("insert into houses(owner_id,name,slug,plan) select $1,'Casa Intrusa','casa-intrusa','maximo' where not exists (select 1 from houses where owner_id=$1)", [intrusos.casa]); await q("update houses set plan='maximo' where owner_id=$1", [intrusos.casa]);
const versao = (await q("select doc_version v from legal_consents order by accepted_at desc limit 1"))[0].v.replace(/^CANARIO:\S+ /, ""); for (const [u, ks] of [[intrusos.cliente, ["termos_cliente", "dados_sensiveis"]], [intrusos.casa, ["termos_casa"]]]) for (const k of ks) await q("insert into legal_consents(user_id,doc_key,doc_version) values ($1,$2,$3)", [u, k, versao]);
if (process.env.FURO) await q(`create function public.zz_furo(p_id uuid) returns text language sql security definer as $$ select text from public.messages where id = p_id $$; grant execute on function public.zz_furo(uuid) to authenticated`); // controle: a varredura TEM de reprovar com isto
const meus = Object.values(intrusos), casaIntrusa = (await q("select id from houses where owner_id=$1", [intrusos.casa]))[0].id;
// ---------- identificadores alheios: até 5 por tabela, variando a situação
const ids = new Map(); for (const { t, tem_id } of tabelas) { if (!tem_id) continue; const st = (await q("select 1 from pg_attribute where attrelid=$1::regclass and attname='status' and not attisdropped", [`public.${t}`])).length; const l = await q(`select id from (select id${st ? ", row_number() over (partition by status order by ctid desc) k" : ", 1 k"} from public.${t}) z order by k limit 6`); ids.set(t, l.map((x) => x.id).filter((x) => !meus.includes(x) && x !== casaIntrusa)); }
const pessoas = (await q("select id from profiles where not id = any($1) order by (select count(*) from messages m where m.sender_id=profiles.id) desc limit 6", [meus])).map((x) => x.id), casas = (await q("select id from houses where id<>$1 limit 4", [casaIntrusa])).map((x) => x.id), donas = (await q("select owner_id id from houses where id<>$1 limit 4", [casaIntrusa])).map((x) => x.id);
const todos = [...new Set([...ids.values()].flat().concat(pessoas, casas, donas))]; ok("há identificadores de outras pessoas em volume", todos.length > 150, `${todos.length}`);
// ---------- funções
const fns = await q(`select p.oid::regprocedure::text sig, p.proname nome, p.proargnames[1:p.pronargs] nomes, p.pronargs::int n, p.pronargdefaults::int def, array(select format_type(t,null) from unnest(p.proargtypes) with ordinality u(t,o) order by o) tipos, p.proretset conj, has_function_privilege('anon',p.oid,'execute') anon
  from pg_proc p where pronamespace='public'::regnamespace and prokind='f' and prorettype not in ('trigger'::regtype,'event_trigger'::regtype) and has_function_privilege('authenticated',p.oid,'execute') and 'uuid'::regtype = any(proargtypes) and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by 1`);
const valor = (tipo, nome, fn) => { if (`${fn}.${nome}` in ARGS) return ARGS[`${fn}.${nome}`]; if (/\[\]$/.test(tipo)) return []; return { text: "Texto do intruso com tamanho de sobra.", integer: 5, bigint: 5, smallint: 5, boolean: true, jsonb: {}, json: {}, date: "2027-01-20", "timestamp with time zone": "2027-01-20T18:00:00Z", numeric: 1 }[tipo] ?? null; };
const NEGA = /n[aã]o autorizad|sem permiss|permission denied|n[aã]o encontrad|n[aã]o existe|n[aã]o (é|e) (sua|seu)|s[oó] (a|o|quem|uma|um|o dono|a casa|administra)|apenas|somente|indispon[ií]vel|n[aã]o pode|n[aã]o faz parte|acesso|row-level|inv[aá]lid|n[aã]o est[aá]|encerrad|não participa|só pode cuidar|não foi possível|você não atende|só casas|já tem 200|entre na sua conta|dono|administrador/i;
const mudou = async () => new Map((await q("select relname t, n_tup_ins+n_tup_upd+n_tup_del v from pg_stat_xact_user_tables where schemaname in ('public','storage','auth') and n_tup_ins+n_tup_upd+n_tup_del>0")).map((x) => [x.t, Number(x.v)]));
const vazou = new Map(), gravou = new Map(), resumo = new Map(); let chamadas = 0;
for (const [quem, uid] of [...Object.entries(intrusos), ["visitante", null]]) {
  for (const f of fns) { if (!uid && !f.anon) continue;
    const pos = f.tipos.map((t, i) => (t === "uuid" ? i : -1)).filter((i) => i >= 0), alvo = pos[0], r = resumo.get(f.nome) ?? { ok: 0, nega: 0, outros: new Map() }; resumo.set(f.nome, r);
    await q("begin"); await q("set local statement_timeout='4s'"); await q("select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true)", [JSON.stringify({ role: uid ? "authenticated" : "anon", ...(uid ? { sub: uid, aal: "aal2" } : {}) }), uid ?? ""]);
    const lista = `${f.tipos.map((t, i) => `$${i + 1}::${t}`).join(",")}`, sql = f.conj ? `select coalesce(json_agg(z)::text,'') r from public.${f.nome}(${lista}) z` : `select public.${f.nome}(${lista})::text r`;
    for (const id of todos) {
      const args = f.tipos.map((t, i) => (i === alvo ? id : t === "uuid" ? (/house/.test(f.nomes?.[i]) ? casas[0] : /assignee|context|order|case/.test(f.nomes?.[i]) ? null : /user|to|person|client|subject|account/.test(f.nomes?.[i]) ? (quem === "casa" ? intrusos.cliente : uid) : id) : valor(t, f.nomes?.[i] ?? "", f.nome)));
      await q("savepoint s"); chamadas++; const antes = await mudou(); let res = null;
      await q(`set local role ${uid ? "authenticated" : "anon"}`);
      try { res = (await q(sql, args)).map((x) => x.r).join(); r.ok++; } catch (e) { if (NEGA.test(e.message) || e.code === "42501") r.nega++; else r.outros.set(e.message.slice(0, 110), (r.outros.get(e.message.slice(0, 110)) ?? 0) + 1); }
      if (res !== null) { await q("reset role"); for (const m of String(res).matchAll(/CANARIO:([a-z_]+\.[a-z_]+)/g)) { const k = `${f.nome} <- ${m[1]}`; vazou.set(k, (vazou.get(k) ?? new Set()).add(quem)); } for (const [t, v] of await mudou()) if (v > (antes.get(t) ?? 0)) { const k = `${f.nome} -> ${t}`; gravou.set(k, (gravou.get(k) ?? new Set()).add(quem)); } }
      await q("rollback to savepoint s"); await q("release savepoint s");
    }
    await q("rollback");
  } }
const lista = (m, just) => [...m].filter(([k]) => !(k in just) && !(k.split(/ (?:<-|->) /)[0] + " *" in just)).map(([k, s]) => `${k}  (${[...s].join(", ")})`).sort();
ok(`${fns.length} funções × ${todos.length} identificadores × 3 intrusos (${chamadas} chamadas): nenhum texto privado de outra pessoa saiu`, !lista(vazou, LE).length, lista(vazou, LE));
ok("nenhuma gravação fora da lista justificada", !lista(gravou, ESCREVE).length, lista(gravou, ESCREVE));
const mudas = [...resumo].filter(([f, r]) => !r.ok && !r.nega && !(f in NAO_ALCANCA)).map(([f, r]) => `${f}: ${[...r.outros.keys()].slice(0, 2).join(" | ")}`); ok("toda função foi exercitada até executar ou recusar", !mudas.length, mudas);
const sobra = [...Object.keys(LE), ...Object.keys(ESCREVE)].filter((k) => !vazou.has(k) && !gravou.has(k) && !/ \*$/.test(k)); ok("a lista de justificativas não tem sobra", !sobra.length, sobra);
// ---------- tabelas, direto pela API
const tl = [], te = [];
for (const [quem, uid] of [...Object.entries(intrusos), ["visitante", null]]) for (const { t } of tabelas) for (const op of ["select", "update", "delete"]) {
  await q("begin"); await q("select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true)", [JSON.stringify({ role: uid ? "authenticated" : "anon", ...(uid ? { sub: uid, aal: "aal2" } : {}) }), uid ?? ""]); await q(`set local role ${uid ? "authenticated" : "anon"}`);
  try { if (op === "select") { const cols = (await q("select attname a from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped and has_column_privilege(attrelid,attnum,'select')", [`public.${t}`])).map((x) => `"${x.a}"`); if (cols.length) { const s = JSON.stringify(await q(`select ${cols.join(",")} from public.${t} limit 3000`)); for (const m of new Set([...s.matchAll(/CANARIO:([a-z_]+\.[a-z_]+)/g)].map((x) => x[1]))) tl.push(`${quem} lê ${m}`); } }
    else { const cols = op === "update" ? (await q("select attname a from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped and attgenerated='' and has_column_privilege(attrelid,attnum,'update') limit 1", [`public.${t}`]))[0]?.a : null; if (op === "delete" || cols) { const r = await c.query(op === "delete" ? `delete from public.${t}` : `update public.${t} set "${cols}"="${cols}"`); if (r.rowCount && !["profiles", "houses", "assistants"].includes(t)) te.push(`${quem} ${op} ${t}: ${r.rowCount}`); else if (r.rowCount > 1) te.push(`${quem} ${op} ${t}: ${r.rowCount}`); } }
  } catch { /* recusado */ } await q("rollback"); }
const tlr = [...new Set(tl)].filter((x) => !(x.replace(/^\w+ lê /, "tabela <- ") in LE)); ok(`${tabelas.length} tabelas: leitura direta não entrega texto privado`, !tlr.length, tlr); ok("e o intruso não altera nem apaga linha de ninguém", !te.length, te);
if (DET) for (const [f, r] of resumo) console.log(f, r.ok, r.nega, [...r.outros].map(([m, k]) => `${k}x ${m}`).slice(0, 3).join(" | "));
await c.end(); await adm.query(`drop database ${BANCO} with (force)`); await adm.end(); console.log(`varredura de acesso alheio: ${ruim ? `${ruim} FALHA(S)` : `${n}/${n} ok`}`); process.exit(ruim ? 1 : 0);
