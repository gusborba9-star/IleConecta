// Homologação contra a PILHA REAL do Supabase (Postgres 17, GoTrue, PostgREST, Storage, pg_cron, Vault), local e descartável, com dados sintéticos.
// Roda no CI (.github/workflows/validacao-integrada.yml), que tem Docker. NUNCA contra o hospedado: só aceita 127.0.0.1/localhost.
// Fases (o estado passa por PILHA_DIR):
//   montar     aplica as migrations uma a uma, como `postgres` (sem superusuário), na ordem, SEM a 0233 — o mesmo que a promoção manual faz
//   semear     cria contas pelo Auth real, casas, pagamento, livro-razão, arquivos pela API de Storage e um segundo fator real
//   conferir X login, RLS, MFA, arquivos e estrutura; "antes" grava a referência, "depois" compara com ela
//   restaurar  (em pilha NOVA e vazia) decifra e restaura banco, arquivos e donos; mede o tempo
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawnSync, spawn } from "node:child_process";
import { conferirSelo, nomeDoSelo } from "../backup/conjunto.mjs";
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const raiz = new URL("../../", import.meta.url).pathname, DIR = process.env.PILHA_DIR ?? "/tmp/pilha"; mkdirSync(DIR, { recursive: true });
const E = process.env, API = E.PILHA_API_URL ?? "", DB = E.PILHA_DB_URL ?? "", ANON = E.PILHA_ANON_KEY ?? "", SERVICO = E.PILHA_SERVICE_KEY ?? "";
const local = (u) => /^(https?|postgres(ql)?):\/\/([^@/]*@)?(127\.0\.0\.1|localhost)[:/]/.test(u + "/");
if (!local(API) || !local(DB)) { console.error("Recusado: só roda contra a pilha local."); process.exit(2); }
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d !== "" && d !== undefined ? " — " + String(d).slice(0, 400) : ""}`); if (!c) bad++; return c; };
const cmd = (c, a, input, env = E) => { const r = spawnSync(c, a, { input, encoding: "utf8", env, maxBuffer: 1 << 28 }); return { ok: r.status === 0, out: r.stdout ?? "", err: r.stderr ?? "" }; };
const psql = (sql, ...a) => { const r = cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...a, "-d", DB], sql); if (!r.ok) throw new Error(r.err.slice(0, 800)); return r.out.trim(); };
const jq = (sql) => JSON.parse(psql(`select coalesce(json_agg(x), '[]') from (${sql}) x`));
const http = async (path, { method = "GET", token = ANON, body, headers = {}, raw } = {}) => {
  const r = await fetch(API + path, { method, headers: { apikey: ANON, Authorization: `Bearer ${token}`, ...(raw ? {} : { "Content-Type": "application/json" }), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const buf = Buffer.from(await r.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { /* binário */ }
  return { status: r.status, json, buf };
};
const sha = (b) => createHash("sha256").update(b).digest("hex");
const ESTADO = join(DIR, "estado.json"), ler = () => JSON.parse(readFileSync(ESTADO, "utf8")), gravar = (o) => writeFileSync(ESTADO, JSON.stringify(o));
const login = async (p) => (await http("/auth/v1/token?grant_type=password", { method: "POST", body: { email: p.email, password: p.senha } })).json?.access_token ?? null;
/** TOTP (RFC 6238), como um aplicativo autenticador faria. */
function totp(segredo, t = Date.now()) {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = ""; for (const c of segredo.replace(/=+$/, "")) bits += abc.indexOf(c).toString(2).padStart(5, "0");
  const k = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))), m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac("sha1", k).update(m).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
const elevar = async (token, fator, segredo) => {
  const d = await http(`/auth/v1/factors/${fator}/challenge`, { method: "POST", token, body: {} });
  const v = await http(`/auth/v1/factors/${fator}/verify`, { method: "POST", token, body: { challenge_id: d.json?.id, code: totp(segredo) } });
  return v.json?.access_token ?? null;
};
const aal = (t) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).aal;
const rpc = (nome, token, body = {}) => http(`/rest/v1/rpc/${nome}`, { method: "POST", token, body });

async function montar() {
  // As rotinas criadas pelas migrations antigas apontam para o endereço de produção: o agendador fica desligado ANTES de existirem.
  const adm = DB.replace("//postgres:", "//supabase_admin:");
  const off = cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", adm], "alter system set cron.launch_active_jobs = off;\nselect pg_reload_conf();");
  if (!ok("agendador de rotinas desligado na pilha (nenhuma chamada sai para produção)", off.ok, off.err)) return;
  const dir = join(raiz, "supabase/migrations"), arqs = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const lista = arqs.filter((f) => !f.startsWith("0233_"));
  ok("a 0233 existe no repositório e fica FORA da lista aplicada", arqs.length === lista.length + 1);
  psql("create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);");
  const falhas = [];
  for (const [i, f] of lista.entries()) {
    const r = cmd("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-1", "-f", join(dir, f), "-d", DB]);
    if (!r.ok) falhas.push(`${f}: ${r.err.replace(/\s+/g, " ").slice(0, 260)}`);
    else psql(`insert into supabase_migrations.schema_migrations(version, name) values ('${String(20260101000000 + i)}', '${f.replace(".sql", "")}');`);
    if (falhas.length > 5) break;
  }
  ok(`${lista.length} migrations aplicadas uma a uma como postgres, sem superusuário`, falhas.length === 0, falhas.join("\n     "));
  ok("health_cron() é a da 0241 mesmo sem a 0233", psql("select position('cron_edge_runs' in pg_get_functiondef('public.health_cron()'::regprocedure)) > 0") === "t");
  ok("rotinas agendadas no pg_cron real", Number(psql("select count(*) from cron.job where active")) >= 38, psql("select count(*) from cron.job where active"));
}

async function semear() {
  const pessoas = {}, senha = () => `Aa1!${randomBytes(9).toString("base64url")}`;
  for (const [k, tipo, nome] of [["donaA", "casa", "Casa Alfa"], ["donaB", "casa", "Casa Beta"], ["cliente", "cliente", "Cliente Um"], ["admin", "cliente", "Administração"]]) {
    const p = { email: `${k.toLowerCase()}@pilha.test`, senha: senha() };
    const r = await http("/auth/v1/signup", { method: "POST", body: { email: p.email, password: p.senha, data: { account_type: tipo, display_name: nome, city: "Salvador", state: "BA", category: "Outro" } } });
    p.id = r.json?.user?.id ?? r.json?.id; pessoas[k] = p; ok(`Auth real cria ${k}`, !!p.id, r.status === 200 ? "" : `${r.status} ${JSON.stringify(r.json)}`);
  }
  const casas = jq("select id, owner_id, slug from public.houses");
  ok("o gatilho em auth.users criou perfil e casa", casas.length === 2 && Number(psql("select count(*) from public.profiles")) === 4);
  const casaDe = (p) => casas.find((c) => c.owner_id === p.id)?.id; const A = casaDe(pessoas.donaA), B = casaDe(pessoas.donaB);
  psql(`set session_replication_role = replica;
    insert into public.admins(user_id, is_owner) values ('${pessoas.admin.id}', true) on conflict do nothing;
    insert into public.service_orders(id, house_id, client_id, title, price_cents, status) values ('c0000000-0000-4000-8000-000000000001','${A}','${pessoas.cliente.id}','Consulta',10000,'confirmado');
    insert into public.payments(id, order_id, provider, provider_ref, stripe_account_id, gross_cents, fee_cents, status, fee_rule_version, confirmed_at) values ('c0000000-0000-4000-8000-0000000000a1','c0000000-0000-4000-8000-000000000001','stripe','cs_pilha','acct_pilha',10000,400,'confirmado','v2-2026-10',now());
    insert into public.ledger_entries(payment_id, house_id, entry_type, amount_cents, mode) select 'c0000000-0000-4000-8000-0000000000a1','${A}', t, v, 'test' from (values ('bruto',10000),('plataforma',400),('casa',9600)) x(t,v);`);
  psql(`insert into public.house_tax_ids(house_id, kind, doc_enc, masked, set_by) values ('${A}', 'cpf', pgp_sym_encrypt('52998224725', public.tax_id_key()), '***.982.247-**', '${pessoas.donaA.id}');`);
  const chaveDoc = psql("select public.tax_id_key()"); ok("documento da casa cifrado com a chave do cofre", chaveDoc.length > 20);
  // arquivos pela API real de Storage, com o token de quem envia
  const tA = await login(pessoas.donaA), tB = await login(pessoas.donaB), arquivos = [];
  const enviar = async (b, nome, corpo, tipo, token) => { const r = await http(`/storage/v1/object/${b}/${nome}`, { method: "POST", token, raw: corpo, headers: { "Content-Type": tipo } }); if (r.status === 200) arquivos.push({ b, nome, sha: sha(corpo), tipo }); return r; };
  let r = await enviar("avatars", `${pessoas.donaA.id}/foto.png`, randomBytes(40_000), "image/png", tA); ok("dona envia a própria foto", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  r = await enviar("covers", `${pessoas.donaB.id}/capa.webp`, randomBytes(90_000), "image/webp", tB); ok("outra dona envia a própria capa", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  r = await enviar("avatars", `${pessoas.donaA.id}/invasao.png`, randomBytes(100), "image/png", tB); ok("ninguém grava na pasta de outra pessoa (política real do Storage)", r.status >= 400, r.status);
  r = await enviar("chat-files", "privado/laudo.pdf", randomBytes(60_000), "application/pdf", SERVICO); ok("arquivo privado gravado pelo serviço", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  // segundo fator real
  const tAdm = await login(pessoas.admin);
  const f = await http("/auth/v1/factors", { method: "POST", token: tAdm, body: { factor_type: "totp", friendly_name: "app" } });
  const fator = { id: f.json?.id, segredo: f.json?.totp?.secret };
  if (ok("Auth real cadastra o segundo fator (TOTP)", !!fator.segredo, `${f.status} ${JSON.stringify(f.json)?.slice(0, 200)}`)) {
    const n = await rpc("admin_set_mfa_enforcement", tAdm, { p_on: true }); ok("sem segundo fator (aal1) não dá para ligar a exigência", n.status >= 400 && /mfa_required/.test(JSON.stringify(n.json)), `${n.status} ${JSON.stringify(n.json)}`);
    const t2 = await elevar(tAdm, fator.id, fator.segredo); ok("código do autenticador eleva a sessão para aal2", !!t2 && aal(t2) === "aal2");
    const s = t2 ? await rpc("admin_set_mfa_enforcement", t2, { p_on: true }) : { status: 0 }; ok("em aal2 o dono liga a exigência", s.status === 200 && s.json === true, `${s.status} ${JSON.stringify(s.json)}`);
  }
  gravar({ pessoas, A, B, arquivos, fator, chaveDoc });
}

/** Tempo real de verdade (servidor Realtime do Supabase), com as mesmas escutas do app: quem deve recebe na hora; terceiro e visitante, nunca. */
async function tempoReal() {
  const { createClient } = await import("@supabase/supabase-js"), { pessoas: P } = ler(), abertos = [];
  const ouvir = async (p) => {
    const c = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } }), ev = { pings: [], avisos: [], bruto: [], estado: "" }; abertos.push(c);
    let id = "00000000-0000-0000-0000-000000000000";
    if (p) { const { data, error } = await c.auth.signInWithPassword({ email: p.email, password: p.senha }); if (error) throw error; id = data.user.id; await c.realtime.setAuth(data.session.access_token); }
    // terceiro e visitante tentam escutar TUDO, sem filtro: quem segura é a regra do banco, não o filtro do app
    const f = (coluna) => (p?.curioso || !p ? {} : { filter: `${coluna}=eq.${id}` });
    await new Promise((pronto) => { const fim = setTimeout(pronto, 20_000); c.channel(`t-${randomBytes(4).toString("hex")}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "live_pings", ...f("user_id") }, (x) => { ev.pings.push(x.new); ev.bruto.push(x); })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", ...f("user_id") }, (x) => { ev.avisos.push(x.new); ev.bruto.push(x); })
      .on("system", {}, (m) => { if (m.extension === "postgres_changes" && m.status === "ok") { ev.estado = "ok"; clearTimeout(fim); pronto(); } else if (m.status === "error") ev.estado = m.message; })
      .subscribe(); });
    return { c, id, ev };
  };
  const dona = await ouvir(P.donaA), cliente = await ouvir(P.cliente), outra = await ouvir({ ...P.donaB, curioso: true }), visitante = await ouvir(null);
  ok("app da casa e do cliente conectam no tempo real", dona.ev.estado === "ok" && cliente.ev.estado === "ok", `${dona.ev.estado} / ${cliente.ev.estado}`);
  const abre = await cliente.c.rpc("open_conversation", { p_other: dona.id }); ok("cliente abre a conversa", !abre.error, abre.error?.message);
  await new Promise((r) => setTimeout(r, 1500)); const antes = dona.ev.pings.length, t0 = Date.now();
  const m = await cliente.c.from("messages").insert({ conversation_id: abre.data, sender_id: cliente.id, text: "Mensagem em tempo real", from_assistant: false }); ok("cliente envia a mensagem", !m.error, m.error?.message);
  while (dona.ev.pings.length === antes && Date.now() - t0 < 15_000) await new Promise((r) => setTimeout(r, 20));
  ok("a casa é avisada na hora, sem recarregar", dona.ev.pings.slice(antes).some((x) => x.topic === "messages"), `${Date.now() - t0} ms`);
  const lida = await dona.c.from("messages").select("text").eq("conversation_id", abre.data); ok("e lê a mensagem pelas regras de sempre", lida.data?.some((x) => x.text === "Mensagem em tempo real"), lida.error?.message);
  psql(`insert into public.notifications(user_id, text) values ('${cliente.id}', 'Aviso de teste');`); await new Promise((r) => setTimeout(r, 3000));
  ok("o sino do cliente recebe o aviso dele na hora", cliente.ev.avisos.some((x) => x.text === "Aviso de teste"));
  ok("outra casa escutando sem filtro não recebe nada dos outros", outra.ev.pings.every((x) => x.user_id === outra.id) && outra.ev.avisos.every((x) => x.user_id === outra.id), JSON.stringify([outra.ev.pings.length, outra.ev.avisos.length]));
  ok("visitante sem conta não recebe nada", visitante.ev.pings.length === 0 && visitante.ev.avisos.length === 0, JSON.stringify(visitante.ev.bruto).slice(0, 380));
  ok("o aviso não carrega o texto da mensagem", !JSON.stringify(dona.ev.pings).includes("Mensagem em tempo real"));
  for (const c of abertos) await c.removeAllChannels();
}

/** Retrato do que precisa voltar igual. */
function retrato() {
  const fp = readFileSync(join(raiz, "supabase/verify/fingerprint.sql"), "utf8").trim().replace(/;\s*$/, "");
  const estrutura = Object.fromEntries(jq(fp).map((r) => [`${r.kind}|${r.name}`, r.h]));
  const tabelas = Object.fromEntries(jq("select relname t from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 1").map(({ t }) => [t, psql(`select count(*)||':'||md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from public."${t}" x`)]));
  return { estrutura, tabelas,
    servico: psql("select md5(string_agg(table_name||privilege_type, '|' order by table_name, privilege_type)) from information_schema.role_table_grants where table_schema='public' and grantee='service_role'"),
    gatilhosAuth: psql("select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid='auth.users'::regclass and not tgisinternal"),
    politicasStorage: psql("select count(*)||':'||md5(string_agg(policyname||tablename||cmd||roles::text||coalesce(qual,'')||coalesce(with_check,''), '|' order by policyname)) from pg_policies where schemaname='storage'"),
    realtime: psql("select string_agg(tablename, ',' order by tablename) from pg_publication_tables where pubname='supabase_realtime' and schemaname='public'"),
    rotinas: psql("select count(*)||':'||md5(string_agg(jobname||schedule||command, '|' order by jobname)) from cron.job"),
    buckets: psql("select md5(string_agg(id||public::text||coalesce(file_size_limit::text,'')||coalesce(allowed_mime_types::text,''), '|' order by id)) from storage.buckets"),
    objetos: psql("select string_agg(bucket_id||'/'||name||'='||coalesce(owner_id,'')||':'||(metadata->>'size')||':'||(metadata->>'mimetype')||':'||created_at::text, '|' order by bucket_id, name) from storage.objects"),
    historico: psql("select count(*)||':'||max(name) from supabase_migrations.schema_migrations"),
    padraoPrivilegios: psql("select md5(string_agg(pg_get_userbyid(d.defaclrole)||d.defaclobjtype::text||a.grantee::regrole::text||a.privilege_type, '|' order by pg_get_userbyid(d.defaclrole), d.defaclobjtype::text, a.grantee::regrole::text, a.privilege_type)) from pg_default_acl d join pg_namespace n on n.oid=d.defaclnamespace, aclexplode(d.defaclacl) a where n.nspname='public' and a.grantee <> 0"),
  };
}

async function conferir(quando) {
  const { pessoas: P, A, arquivos, fator } = ler(), ref = join(DIR, "antes.json");
  // os testes tentam alterações e mexem em datas: a referência é o ÚLTIMO estado antes do backup e a comparação usa o PRIMEIRO depois da restauração
  let r = quando === "depois" ? retrato() : null;
  const tA = await login(P.donaA), tB = await login(P.donaB), tC = await login(P.cliente), tAdm = await login(P.admin);
  ok("as quatro contas entram com a MESMA senha", !!(tA && tB && tC && tAdm));
  const errada = await login({ ...P.cliente, senha: "senha-errada-123" }); ok("senha errada não entra", errada === null);
  // isolamento (JWT real + PostgREST real)
  const pg = async (t) => (await http("/rest/v1/payments?select=id", { token: t })).json;
  ok("visitante não lê pagamentos", ((r) => r.status >= 400 || r.json?.length === 0)(await http("/rest/v1/payments?select=id")));
  ok("cliente lê só o próprio pagamento; outra casa não lê", (await pg(tC))?.length === 1 && (await pg(tB))?.length === 0, JSON.stringify([await pg(tC), await pg(tB)]));
  const livro = async (t) => { const r = await http("/rest/v1/ledger_entries?select=id", { token: t }); return r.status === 200 ? r.json.length : -r.status; };
  ok("a casa vê o próprio livro-razão; a outra casa e o cliente não", (await livro(tA)) === 3 && (await livro(tB)) <= 0 && (await livro(tC)) <= 0, JSON.stringify([await livro(tA), await livro(tB), await livro(tC)]));
  const alt = await http(`/rest/v1/houses?id=eq.${A}`, { method: "PATCH", token: tB, body: { description: "invadida" }, headers: { Prefer: "return=representation" } });
  ok("uma casa não altera a outra", alt.status >= 400 || alt.json?.length === 0, alt.status);
  const plano = await http(`/rest/v1/houses?id=eq.${A}`, { method: "PATCH", token: tA, body: { plan: "maximo" }, headers: { Prefer: "return=representation" } });
  ok("a dona não dá a si mesma um plano pago", psql(`select plan from public.houses where id='${A}'`) !== "maximo", plano.status);
  const ins = await http("/rest/v1/ledger_entries", { method: "POST", token: tA, body: { payment_id: "c0000000-0000-4000-8000-0000000000a1", house_id: A, entry_type: "casa", amount_cents: 1 } });
  ok("ninguém lança no livro-razão pela API", ins.status >= 400, ins.status);
  const upd = await http("/rest/v1/ledger_entries?entry_type=eq.casa", { method: "PATCH", token: SERVICO, body: { amount_cents: 1 } });
  ok("nem a chave de serviço altera o livro-razão", upd.status >= 400, upd.status);
  // MFA
  ok("administração em aal1 é recusada com a exigência ligada", (await rpc("is_admin", tAdm)).json !== true);
  const t2 = await elevar(tAdm, fator.id, fator.segredo); ok("o MESMO aplicativo autenticador continua valendo e libera a administração", !!t2 && aal(t2) === "aal2" && (await rpc("admin_can", t2, { p_module: "dono" })).json === true);
  // arquivos
  const baixa = async (a, t) => http(a.b === "chat-files" ? `/storage/v1/object/authenticated/${a.b}/${a.nome}` : `/storage/v1/object/public/${a.b}/${a.nome}`, { token: t });
  let iguais = 0; for (const a of arquivos) { const g = await baixa(a, SERVICO); if (g.status === 200 && sha(g.buf) === a.sha) iguais++; }
  ok("todos os arquivos abrem e têm os mesmos bytes", iguais === arquivos.length && arquivos.length === 3, `${iguais}/${arquivos.length}`);
  ok("arquivo privado não abre para outra pessoa nem para visitante", (await baixa(arquivos.find((a) => a.b === "chat-files"), tC)).status >= 400 && (await baixa(arquivos.find((a) => a.b === "chat-files"), ANON)).status >= 400);
  const apaga = await http(`/storage/v1/object/avatars/${P.donaA.id}/foto.png`, { method: "DELETE", token: tB });
  ok("ninguém apaga o arquivo de outra pessoa", apaga.status >= 400 || (await baixa(arquivos[0], ANON)).status === 200, apaga.status);
  if (quando === "antes") { r = retrato(); writeFileSync(ref, JSON.stringify(r)); ok("referência gravada", Object.keys(r.estrutura).length > 3000 && !!r.gatilhosAuth && !!r.objetos, `${Object.keys(r.estrutura).length} objetos; ${r.gatilhosAuth}`); return; }
  const a = JSON.parse(readFileSync(ref, "utf8"));
  // CHECKs: o dump reescreve parênteses de AND aninhado (mesma lógica): comparadas em `restricoes` sem parênteses pelo ensaio local
  const dif = Object.keys({ ...a.estrutura, ...r.estrutura }).filter((k) => a.estrutura[k] !== r.estrutura[k]), semCheck = dif.filter((k) => !k.startsWith("restricao|"));
  ok("estrutura, permissões e políticas idênticas (tabelas, funções, RLS, gatilhos, índices, grants de anon/authenticated)", semCheck.length === 0, semCheck.slice(0, 12).join(", "));
  ok("mesmas restrições (nome a nome)", !dif.some((k) => k.startsWith("restricao|") && (!(k in a.estrutura) || !(k in r.estrutura))), dif.filter((k) => k.startsWith("restricao|")).slice(0, 8).join(", "));
  const dt = Object.keys(a.tabelas).filter((k) => a.tabelas[k] !== r.tabelas[k]); ok("conteúdo idêntico em todas as tabelas (contagem e resumo por linha)", dt.length === 0, dt.map((k) => `${k} ${a.tabelas[k]}→${r.tabelas[k]}`).join("; "));
  for (const [k, n] of [["servico", "permissões da chave de serviço"], ["gatilhosAuth", "gatilhos em auth.users"], ["politicasStorage", "políticas do Storage"], ["realtime", "publicação do Realtime"], ["rotinas", "rotinas do pg_cron (agenda e comando)"], ["buckets", "regras dos buckets"], ["objetos", "dono, tipo, tamanho e data dos arquivos"], ["historico", "histórico de migrations"], ["padraoPrivilegios", "privilégios padrão do projeto devolvidos"]])
    ok(`${n}: igual`, a[k] === r[k], a[k] === r[k] ? "" : `${a[k]} → ${r[k]}`);
  psql("create table public.nasceu_depois (id int)"); ok("tabela criada DEPOIS da restauração não nasce gravável por visitante", psql("select has_table_privilege('anon','public.nasceu_depois','INSERT, UPDATE, DELETE, TRUNCATE')") === "f"); psql("drop table public.nasceu_depois");
  ok("rotinas voltam DESLIGADAS (ligar é decisão de quem restaura)", psql("select count(*) from cron.job where active") === "0");
  const novo = await http("/auth/v1/signup", { method: "POST", body: { email: "nova@pilha.test", password: "Aa1!nova-conta-x", data: { account_type: "casa", display_name: "Casa Nova" } } });
  ok("conta NOVA depois da restauração ganha perfil e casa (gatilhos de auth.users vivos)", psql(`select count(*) from public.houses where owner_id='${novo.json?.user?.id ?? novo.json?.id}'`) === "1");
  const imut = cmd("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", DB], "delete from public.ledger_entries;"); ok("livro-razão restaurado continua imutável", !imut.ok && /imutável/.test(imut.err));
}

/** O papel do backup contra a pilha real: cria pelo roteiro oficial, como `postgres`, e tenta tudo o que ele NÃO pode fazer. */
async function papel() {
  const { A } = ler(), senha = randomBytes(24).toString("base64url"), { sqlLigar } = await import("../backup/senha_papel_backup.mjs"), { SQL_EXCESSOS } = await import("../backup/backup_horario.mjs");
  const linha = psql(readFileSync(join(raiz, "supabase/ops/papel_backup_leitura.sql"), "utf8")); ok("roteiro cria o papel como postgres, sem superusuário, e as conferências passam", /^APROVADO/.test(linha), linha);
  ok("recém-criado não abre acesso: sem login e sem senha", psql("select rolcanlogin from pg_roles where rolname='backup_leitura'") === "f");
  psql(sqlLigar(senha));
  const url = DB.replace(/\/\/[^@]*@/, `//backup_leitura:${senha}@`); writeFileSync(join(DIR, "url_backup.txt"), url, { mode: 0o600 });
  const q = (sql) => { const r = cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", url], sql); return { ...r, out: r.out.trim() }; }, W = "set default_transaction_read_only = off;\n";   // o papel pode desligar essa barreira: os testes a desligam
  ok("entra com a senha (verificador SCRAM gerado fora do banco)", q("select current_user").out === "backup_leitura", q("select 1").err);
  ok("vê todas as rotinas, pagamentos e contas (sem filtro de RLS)", ["cron.job", "public.payments", "public.ledger_entries", "auth.users", "storage.objects"].every((t) => q(`select count(*) from ${t}`).out === psql(`select count(*) from ${t}`)));
  ok("trava do script: aceita este papel e recusa o postgres", q(SQL_EXCESSOS).ok && q(SQL_EXCESSOS).out === "" && /papel privilegiado/.test(psql(SQL_EXCESSOS)), q(SQL_EXCESSOS).out);
  const nega = (n, sql) => { const r = q(W + "begin;\n" + sql + ";\nrollback;"); ok(`negado: ${n}`, !r.ok && /permission denied|must be|Only roles|not permitted/i.test(r.err), r.ok ? "PERMITIDO" : r.err.trim().split("\n")[0].slice(0, 160)); };
  nega("inserir", `insert into public.houses(id) values ('${A}')`); nega("alterar", "update public.houses set plan='maximo'"); nega("apagar", "delete from public.payments"); nega("esvaziar", "truncate public.notifications");
  nega("alterar contas do Auth", "update auth.users set email='x@x.x'"); nega("apagar registro de arquivo", "delete from storage.objects"); nega("mudar tabela", "alter table public.houses add column x int"); nega("remover tabela", "drop table public.houses");
  nega("desligar RLS", "alter table public.payments disable row level security"); nega("criar tabela", "create table public.x(i int)"); nega("criar função", "create function public.x() returns int language sql as 'select 1'");
  nega("virar postgres", "set role postgres"); nega("virar service_role", "set role service_role"); nega("criar papel", "create role x"); nega("dar a si administração", "alter role backup_leitura createrole"); nega("dar-se escrita", "grant pg_write_all_data to backup_leitura");
  nega("ler segredo do cofre em claro", "select decrypted_secret from vault.decrypted_secrets"); nega("CPF/CNPJ pela função do sistema", "select public.tax_id_key()"); nega("rodar programa no servidor", "copy (select 1) to program 'true'"); nega("ler arquivo do servidor", "select pg_read_file('/etc/passwd')");
  const antes = psql("select count(*) from cron.job"), ap = q(W + "select cron.unschedule(jobid) from cron.job where username='postgres' limit 1;"); ok("não remove rotina de outro papel", psql("select count(*) from cron.job") === antes, ap.err.trim().split("\n")[0]);
  // o hospedado tem pg_net; aqui ele entra só para medir o que PUBLIC permite e sai em seguida (nunca com requisição pendente)
  const temNet = cmd("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", DB], "create extension pg_net with schema extensions;"); if (!temNet.ok) console.log("pg_net:", temNet.err.slice(0, 160));
  const ag = q(W + "select cron.schedule('sonda','0 0 1 1 *','select 1');"), net = q(W + "begin; select net.http_get('http://127.0.0.1:9/'); rollback;"), fila = q(W + "begin; update net.http_request_queue set url = url; delete from cron.job_run_details; rollback;"); psql("drop extension if exists pg_net");   // privilégio de PUBLIC dado pela plataforma: não some com GRANT/REVOKE do papel
  console.log(`RESIDUAL agendar rotina própria: ${ag.ok ? "PERMITIDO" : "negado"} | requisição de rede pelo banco: ${net.ok ? "PERMITIDO" : "negado"} | mexer na fila do pg_net e no registro do pg_cron: ${fila.ok ? "PERMITIDO" : "negado"} ${ag.err.slice(0, 120)} ${net.err.slice(0, 120)}`);
  const lim = q(W + "select cron.unschedule('sonda');"); if (!lim.ok) console.log(lim.err.slice(0, 200));   // só o próprio papel remove a rotina dele
  ok("rotinas de volta ao estado anterior", psql("select count(*) from cron.job") === antes);
}
/** Janela do papel: todo jeito de ela terminar, com o PostgreSQL, o pg_cron e o POOLER (Supavisor) reais. Termina com o papel ligado, para o ensaio da suspensão. */
async function janela() {
  const url = readFileSync(join(DIR, "url_backup.txt"), "utf8"), u = new URL(url), viaPooler = `postgresql://backup_leitura.pooler-dev:${u.password}@127.0.0.1:54329/postgres`;
  const tenta = (q, onde = DB) => cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", onde], q), espera = (ms) => new Promise((r) => setTimeout(r, ms)), entra = (onde = url) => tenta("select count(*) from auth.users", onde).ok, fora = () => !entra();
  // o pooler bloqueia o endereço por até 2 min depois de várias recusas: as recusas por ele são poucas e contadas, e a entrada legítima espera o bloqueio passar
  const peloPooler = async (f = () => entra(viaPooler)) => { for (let i = 0; i < 15; i++) { if (f()) return true; if (!/CIRCUITBREAKER/.test(tenta("select 1", viaPooler).err)) return f(); await espera(10000); } return false; };
  const sessoes = () => Number(psql("select count(*) from pg_stat_activity where usename='backup_leitura'")), guarda = () => psql("select count(*) from cron.job where jobname='backup-janela-guarda'"), abrir = (m = 5) => psql(`select backup_ops.abrir(${m})`);
  const vencer = (s) => psql(`do $$ begin execute format('alter role backup_leitura valid until %L', clock_timestamp() + interval '${s} seconds'); end $$; update backup_ops.janelas set vence_em = clock_timestamp() + interval '${s} seconds' where fechada_em is null;`);
  const sessao = async (onde, q = "select 'dentro';") => { const p = spawn("psql", ["-X", "-q", "-At", "-d", onde]); p.s = ""; p.stdout.on("data", (d) => (p.s += d)); p.stderr.on("data", (d) => (p.s += d)); p.stdin.on("error", () => {}); p.fim = new Promise((r) => p.on("close", r)); p.stdin.write(q + "\n"); for (let i = 0; i < 80 && !/dentro/.test(p.s); i++) await espera(100); return p; };
  const sozinha = async (n = 0) => { for (let i = 0; i < 60; i++) { if (sessoes() === n) return true; await espera(1000); } return false; };
  const larga = (p) => { p.kill("SIGKILL"); };
  const sql = readFileSync(join(raiz, "supabase/ops/backup_janela.sql"), "utf8"), antes = tenta(sql); ok("com o papel ligado a instalação é recusada e desfeita", !antes.ok && /já está com login/.test(antes.err) && psql("select count(*) from pg_namespace where nspname='backup_ops'") === "0", antes.err.slice(0, 160));
  psql("alter role backup_leitura with nologin"); ok("instalada como postgres, com o papel desligado; instalar não abre acesso", /^APROVADO/.test(psql(sql)) && fora());
  // o pg_cron fica ligado só com a guarda: as rotinas das migrations são desativadas antes
  const adm = DB.replace("//postgres:", "//supabase_admin:"), rotinas = psql("select count(*) from cron.job"); psql("select cron.alter_job(jobid, active := false) from cron.job"); psql("select cron.schedule('sonda-inofensiva', '0 0 29 2 *', 'select 1')"); tenta("alter system set cron.launch_active_jobs = on;\nselect pg_reload_conf();", adm);

  // ---- abrir, expirar, segunda abertura ----
  ok("abrir: entra direto e pelo pooler; a guarda nasce junto", /^ABERTA/.test(abrir()) && entra() && await peloPooler() && guarda() === "1", tenta("select 1", viaPooler).err.slice(0, 200));
  const dois = tenta("select backup_ops.abrir(60)"); ok("segunda abertura é recusada: não estende o prazo nem derruba a cópia em andamento", !dois.ok && /já existe janela aberta/.test(dois.err) && entra());
  const cem = await Promise.all(Array.from({ length: 6 }, () => new Promise((r) => { const p = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", DB, "-c", "select backup_ops.fechar(); select backup_ops.abrir(5)"]); p.on("close", r); }))); ok("aberturas simultâneas nunca deixam duas janelas", psql("select count(*) from backup_ops.janelas where fechada_em is null") === "1", cem.join(","));
  ok("prazo fora de 5 a 60 minutos é recusado", !tenta("select backup_ops.fechar(); select backup_ops.abrir(600)").ok && !tenta("select backup_ops.abrir(null)").ok);
  psql("select backup_ops.fechar()"); ok("fechar pelo proprietário: entrada direta barrada na hora; até 20 s depois, nenhuma sessão, nem a do pooler", fora() && await sozinha() && fora());
  await sozinha(); abrir(); vencer(2); await espera(2500); ok("vencida, a senha é recusada na hora", fora());

  // ---- sessões que sobrevivem ao prazo: ninguém chama nada; só a guarda, no pg_cron real ----
  abrir(); const a = await sessao(url), b = await sessao(viaPooler), c = await sessao(url, "select 'dentro'; select pg_sleep(600);"), d = await sessao(viaPooler, "select 'dentro'; select pg_sleep(600);"); ok("quatro sessões abertas (direta, pelo pooler, ocupada direta e ocupada pelo pooler)", [a, b, c, d].every((p) => /dentro/.test(p.s)) && sessoes() >= 4, `${sessoes()} ${d.s.slice(0, 120)}`); d.kill("SIGKILL");
  c.kill("SIGSTOP"); vencer(3); const t0 = Date.now(); ok("vencido o prazo, a guarda derruba todas sozinha, inclusive a de um cliente que sumiu sem avisar", await sozinha(), `${Math.round((Date.now() - t0) / 1000)} s`);
  for (const p of [a, b]) { p.stdin.write("select 'ainda ' || count(*) from auth.users;\n"); p.stdin.end(); await p.fim; } larga(c); ok("nenhuma das sessões antigas lê mais nada", ![a, b].some((p) => /ainda/.test(p.s)) && fora()); ok("vencida, também não se entra pelo pooler", !entra(viaPooler));
  for (let i = 0; i < 50 && guarda() !== "0"; i++) await espera(1000); ok("a guarda se remove quando não há janela, login nem sessão", guarda() === "0" && psql("select motivo from backup_ops.janelas order by id desc limit 1") === "venceu");

  // ---- o pooler guarda a conexão depois que o cliente sai: encerrar tem de matar essa também, na hora ----
  const envE = { ...E, BACKUP_JANELA: "true", BACKUP_DB_URL: viaPooler }, encerra = (x = {}) => cmd("node", [join(raiz, "scripts/backup/backup_horario.mjs"), "--encerrar"], undefined, { ...envE, ...x });
  abrir(); const entrou = await peloPooler(), presas = sessoes(), enc = encerra(), logo = sessoes(), pp = entra(viaPooler);
  ok("encerrar pela credencial, através do pooler: a conexão que ele guardava morre junto e ninguém entra, nem na mesma hora", entrou && presas > 0 && /encerrada/.test(enc.out) && logo === 0 && !pp && fora(), `guardadas antes: ${presas}, depois: ${logo}; ${enc.out.trim()}`);

  // ---- sessão hostil: tenta impedir o fechamento ----
  abrir(); const h = await sessao(url, "set default_transaction_read_only=off; begin; alter role backup_leitura password 'refem'; select pg_advisory_lock(hashtext('backup_ops.janela')); lock table backup_ops.janelas in access share mode; select 'dentro';");
  const t1 = Date.now(), f = tenta("select backup_ops.fechar()"); ok("sessão que segura a própria linha e as travas não impede o fechamento", /dentro/.test(h.s) && f.ok && /^FECHADA/.test(f.out.trim()) && fora() && await sozinha(), `${Date.now() - t1} ms ${f.err.slice(0, 160)}`); h.stdin.end(); await h.fim;
  const poder = ["select backup_ops.abrir(5)", "select backup_ops.guarda()", "select backup_ops.desligar('venceu')", "select backup_ops.repescar()", "delete from backup_ops.janelas", "alter role backup_leitura valid until 'infinity'", "alter role backup_leitura login"];
  abrir(); ok("a credencial só sabe encerrar: não abre, não estende, não mexe na guarda nem no registro", poder.every((q) => !tenta(`set default_transaction_read_only=off; ${q}`, url).ok) && !tenta("set default_transaction_read_only=off; select cron.unschedule('backup-janela-guarda')", url).ok && guarda() === "1"); psql("select backup_ops.fechar()");

  // ---- a cópia de verdade, com o script do workflow, falhando em cada etapa ----
  const bin = join(DIR, "bin-falha"); mkdirSync(bin, { recursive: true });
  const real = Object.fromEntries(["pg_dump", "pg_restore", "psql", "age"].map((x) => [x, cmd("sh", ["-c", `command -v ${x}`]).out.trim()]));
  const envB = { ...E, BACKUP_JANELA: "true", BACKUP_EXIGIR_SOMENTE_LEITURA: "true", BACKUP_EXIGIR_COMPLETO: "true", BACKUP_DB_URL: url, BACKUP_RCLONE_REMOTE: "DEST:bkp/falhas", BACKUP_S3_ENDPOINT: E.PILHA_S3_URL, BACKUP_S3_ACCESS_KEY_ID: E.PILHA_S3_KEY, BACKUP_S3_SECRET_ACCESS_KEY: E.PILHA_S3_SECRET, BACKUP_S3_REGION: E.PILHA_S3_REGION };
  const copia = (extra = {}) => cmd("node", [join(raiz, "scripts/backup/backup_horario.mjs")], undefined, { ...envB, ...extra }), ctl = async (c) => (await fetch(`${E.BACKUP_DEST_ENDPOINT}/__ctl`, { method: "POST", body: JSON.stringify(c) })).json(), selos = async () => (await ctl({ visiveis: ["bkp", "falhas/manifest/"] })).length;
  const falhas = [["trava de privilégio", "psql", '*pg_auth_members*'], ["dump do banco", "pg_dump", "*-Fc*"], ["índice do dump", "pg_restore", "*-l\\ *"], ["esquema tirado do dump", "pg_restore", "*-s\\ *"], ["complementos", "psql", "*complementos.sql*"], ["cifra", "age", "*db.enc*"], ["envio", null, "falhas/db/"], ["selo", null, "falhas/manifest/"]];
  for (const [nome, prog, padrao] of falhas) {
    for (const x of Object.keys(real)) writeFileSync(join(bin, x), `#!/bin/sh\n${x === prog ? `case "$*" in ${padrao}) echo falha-simulada >&2; exit 9;; esac\n` : ""}exec ${real[x]} "$@"\n`, { mode: 0o755 });
    if (!prog) await ctl({ falhas: [{ op: "PutObject", chave: padrao, status: 403, codigo: "AccessDenied" }] });
    abrir(); const r = copia({ PATH: `${bin}:${E.PATH}` }), fechada = fora(), nSelos = await selos(); if (!prog) await ctl({ falhas: [] }); ok(`falha em "${nome}": execução reprova, janela já fechada, nada selado`, !r.ok && /falha-simulada/.test(r.out + r.err) && fechada && nSelos === 0, `${r.out.slice(-160)}`); if (!fechada) psql("select backup_ops.fechar()");
  }
  abrir(); const sem = copia({ BACKUP_S3_SECRET_ACCESS_KEY: "errada" }); ok("falha nos arquivos do Storage: reprova, janela já fechada, nada selado", !sem.ok && fora() && await selos() === 0 && /NÃO selada/.test(sem.out));

  // ---- interrupção abrupta: o executor morre no meio do dump ----
  writeFileSync(join(bin, "pg_dump"), `#!/bin/sh\nexec ${real.psql} -X -q -d "$BACKUP_DB_URL" -c "select pg_sleep(600)"\n`, { mode: 0o755 }); for (const x of ["psql", "age"]) writeFileSync(join(bin, x), `#!/bin/sh\nexec ${real[x]} "$@"\n`, { mode: 0o755 });
  abrir(); const m = spawn("node", [join(raiz, "scripts/backup/backup_horario.mjs")], { env: { ...envB, PATH: `${bin}:${E.PATH}` }, detached: true, stdio: "ignore" }); for (let i = 0; i < 100 && psql("select count(*) from pg_stat_activity where usename='backup_leitura' and query like '%pg_sleep(600)%' and state='active'") === "0"; i++) await espera(100);
  const vivas = sessoes(); process.kill(-m.pid, "SIGKILL"); vencer(4); for (let i = 0; i < 60 && psql("select rolcanlogin from pg_roles where rolname='backup_leitura'") !== "f"; i++) await espera(1000);
  ok("executor morto no meio do dump: sem ninguém agir, prazo e guarda deixam o banco sem login e sem sessão", vivas > 0 && await sozinha() && fora() && psql("select rolcanlogin from pg_roles where rolname='backup_leitura'") === "f" && await selos() === 0, `${vivas} sessão(ões) no momento da queda`);
  const marca = join(DIR, "marca-janela"); abrir(); const canc = encerra({ BACKUP_DB_URL: url, BACKUP_JANELA_MARCA: marca }), dup = encerra({ BACKUP_DB_URL: url, BACKUP_JANELA_MARCA: marca }), sem2 = encerra({ BACKUP_DB_URL: url });
  ok("passo final do workflow (cancelamento): encerra; repetir não tenta entrar de novo; sem a marca, reconhece que já está fechada", canc.ok && /do banco encerrada/.test(canc.out) && fora() && /já encerrada por esta/.test(dup.out) && /já estava fechada/.test(sem2.out), dup.out + sem2.out + sem2.err);

  // ---- segunda execução ----
  abrir(); await peloPooler(); const c1 = copia({ BACKUP_DB_URL: viaPooler }), s1 = await selos(), morta = sessoes(), c2 = copia(), s2 = await selos(); ok("a cópia boa, pelo pooler, encerra a janela por conta própria e sela um conjunto", c1.ok && s1 === 1 && morta === 0 && psql("select motivo from backup_ops.janelas order by id desc limit 1") === "copia_ok", c1.out.slice(-300) + c1.err.slice(-200));
  ok("segunda execução em seguida: não entra no banco, reprova e não altera o conjunto já selado", !c2.ok && s2 === 1 && fora(), c2.out.slice(-200));
  ok("repescagem da hora: não abre se a cópia deu certo; abre se falhou", psql("select backup_ops.repescar()") === "sem repescagem" && (psql("update backup_ops.janelas set motivo = 'copia_falhou'"), /^ABERTA/.test(psql("select backup_ops.repescar()")))); psql("select backup_ops.fechar()");

  psql("alter role backup_leitura with login valid until 'infinity'; select cron.schedule('backup-janela-guarda','20 seconds','select backup_ops.guarda()')"); let i = 0; while (i++ < 50 && entra()) await espera(1000); ok("login ligado por fora da janela é desligado pela guarda", fora());
  psql("revoke pg_read_all_data from backup_leitura"); ok("papel suspenso não abre janela", /papel suspenso/.test(tenta("select backup_ops.abrir()").err)); psql("grant pg_read_all_data to backup_leitura");
  await sozinha(); for (let k = 0; k < 50 && guarda() !== "0"; k++) await espera(1000); tenta("alter system set cron.launch_active_jobs = off;\nselect pg_reload_conf();", adm);
  psql("select cron.unschedule('sonda-inofensiva')"); psql(readFileSync(join(raiz, "supabase/ops/backup_janela_agendar.sql"), "utf8")); ok("agendamento: duas rotinas novas, nada além", Number(psql("select count(*) from cron.job")) === Number(rotinas) + 2);
  psql("select backup_ops.fechar(); select cron.unschedule(jobid) from cron.job where jobname like 'backup-janela-%'; drop schema backup_ops cascade; alter role backup_leitura with login valid until 'infinity'"); ok("removível sem deixar resto", psql("select count(*) from cron.job") === rotinas && entra());
}
/** Suspensão imediata, com uma sessão já aberta, e religação com senha nova. */
async function suspender() {
  const url = readFileSync(join(DIR, "url_backup.txt"), "utf8"), entra = (u) => cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", u], "select count(*) from auth.users");
  ok("antes: a credencial entra e lê", entra(url).ok);
  const p = spawn("psql", ["-X", "-q", "-At", "-d", url]); let saida = ""; p.stdout.on("data", (d) => (saida += d)); p.stderr.on("data", (d) => (saida += d)); const fechou = new Promise((r) => p.on("close", r));
  p.stdin.on("error", () => {}); p.stdin.write("select 'dentro';\n"); for (let i = 0; i < 50 && !/dentro/.test(saida); i++) await new Promise((r) => setTimeout(r, 100));
  const t0 = Date.now(), r = psql(readFileSync(join(raiz, "supabase/ops/papel_backup_suspender.sql"), "utf8")).split("\n"), ms = Date.now() - t0;
  ok("roteiro de suspensão confirma: suspenso, nenhuma rotina do papel", r.at(-1) === "t|0", r.join(" ")); ok("a sessão aberta foi derrubada", /dentro/.test(saida) && r.includes("t"), `${ms} ms`);
  p.stdin.write("select 'ainda ' || count(*) from auth.users;\n"); p.stdin.end(); await fechou; ok("a sessão antiga não lê mais nada", !/ainda/.test(saida), saida.trim().split("\n").at(-1));
  const n = entra(url); ok("a credencial suspensa não entra de novo", !n.ok && /not permitted to log in/.test(n.err), n.err.trim().slice(0, 160));
  const { sqlLigar } = await import("../backup/senha_papel_backup.mjs"), nova = randomBytes(24).toString("base64url"); psql(sqlLigar(nova));
  ok("religada com senha nova: a nova entra e a antiga não", entra(url.replace(/:[^:@]*@/, `:${nova}@`)).ok && !entra(url).ok);
  psql(readFileSync(join(raiz, "supabase/ops/papel_backup_suspender.sql"), "utf8")); psql("drop role backup_leitura"); ok("o papel pode ser removido sem deixar resto", psql("select count(*) from pg_roles where rolname='backup_leitura'") === "0");
}

async function restaurar() {
  const t0 = Date.now(), env = { ...E, RESTAURAR_DB_URL: DB, RESTAURAR_S3_ENDPOINT: E.PILHA_S3_URL, RESTAURAR_S3_ACCESS_KEY_ID: E.PILHA_S3_KEY, RESTAURAR_S3_SECRET_ACCESS_KEY: E.PILHA_S3_SECRET, RESTAURAR_S3_REGION: E.PILHA_S3_REGION, BACKUP_AGE_KEY_FILE: E.PILHA_AGE_KEY };
  const adm = DB.replace("//postgres:", "//supabase_admin:"); cmd("psql", ["-X", "-q", "-d", adm], "alter system set cron.launch_active_jobs = off;\nselect pg_reload_conf();");
  ok("o projeto novo está vazio", psql("select count(*) from auth.users") === "0" && psql("select count(*) from pg_tables where schemaname='public'") === "0");
  const R = join(DIR, "baixado"); mkdirSync(R, { recursive: true });
  const { baixar } = await import("../backup/nuvem/baixar_copia.mjs"), { abrirDestino } = await import("../backup/destino.mjs"), d0 = await abrirDestino({ ...E, BACKUP_DEST_ACCESS_KEY_ID: "id-leitura", BACKUP_DEST_SECRET_ACCESS_KEY: "segredo-leitura" }, { papel: "leitura" });
  const { execucao } = await baixar({ s3: d0.s3, bucket: d0.bucket, prefixo: d0.prefixo, dir: R, versoes: true }), man = conferirSelo(JSON.parse(readFileSync(join(R, nomeDoSelo(execucao)), "utf8")), execucao);
  for (const [p, s] of [["db", "db.dump"], ["complementos", "comp.sql"]]) {
    const cif = join(R, man.partes[p].nome), d = cmd("age", ["-d", "-i", E.PILHA_AGE_KEY, "-o", join(R, s), cif]); ok(`${s} baixado do destino externo e decifrado com a chave privada`, d.ok, d.err);
  }
  ok("hash do dump e dos complementos confere com o manifesto", sha(readFileSync(join(R, "db.dump"))) === man.dump_sha256 && sha(readFileSync(join(R, "comp.sql"))) === man.complementos_sha256);
  const rp = (fase) => cmd("node", [join(raiz, "scripts/backup/restaurar_projeto.mjs"), join(R, "db.dump"), join(R, "comp.sql"), fase], undefined, env);
  const b = rp("banco"); if (!ok("banco restaurado como postgres, sem superusuário", b.ok, b.ok ? b.out.trim() : b.out + b.err)) return;
  const s = cmd("node", [join(raiz, "scripts/backup/storage_bytes.mjs"), "restaurar", `${man.prefixo}/${man.arquivos.nome}`], undefined, env); ok("arquivos reenviados pela API S3 do projeto restaurado", s.ok, (s.out + s.err).trim());
  const o = rp("donos"); ok("donos, tipos e datas dos arquivos devolvidos", o.ok, (o.out + o.err).trim());
  const de_novo = rp("banco"); ok("restaurar por cima de um banco com dados é recusado", !de_novo.ok && /só se restaura em projeto novo e vazio/.test(de_novo.out));
  console.log(`TEMPO_DE_RESTAURACAO_SEGUNDOS=${((Date.now() - t0) / 1000).toFixed(1)} (dados sintéticos: não vale como RTO de produção)`);
}

const [, , fase, arg] = process.argv;
try { await ({ montar, semear, "tempo-real": tempoReal, papel, janela, suspender, conferir: () => conferir(arg), restaurar }[fase])(); } catch (e) { ok(`fase ${fase} sem erro inesperado`, false, e.stack); }
console.log(`\n${total - bad}/${total} verificações passaram (${fase}${arg ? " " + arg : ""}, pilha REAL local do Supabase)`); process.exit(bad ? 1 : 0);
