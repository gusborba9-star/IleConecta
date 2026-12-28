// ENSAIO DE RESTAURAÇÃO do backup real num Supabase LOCAL, novo e vazio (Docker). É a prova exigida pelo P2 (critérios B1–B10).
// Só LÊ o destino do backup; nunca toca no projeto hospedado (banco e S3 do alvo precisam ser 127.0.0.1/localhost).
// A referência da comparação é o PRÓPRIO dump (linhas de cada tabela dentro do arquivo), então vale para o instante exato da cópia, sem consultar a produção.
// O relatório só tem contagens, resumos e tempos: nenhum dado de pessoa. Uso normal: workflow restauracao-nuvem (scripts/backup/nuvem/nuvem.sh), sem computador próprio.
// Com BACKUP_ESPELHO_DIR a cópia já foi baixada: nada aqui precisa de rede. Com ENSAIO_LOG_PUBLICO=true o log não mostra números nem detalhes (o repositório é público).
// Ambiente: BACKUP_RCLONE_REMOTE + RCLONE_CONFIG_DEST_* | BACKUP_DEST_* | BACKUP_AGE_KEY_FILE | RESTAURAR_DB_URL | RESTAURAR_S3_* | RESTAURAR_API_URL, RESTAURAR_ANON_KEY, ENSAIO_LOGIN_*, ENSAIO_TAX_ID_KEY | ENSAIO_DIR
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { conferirArquivos, conferirSelo, escolher, nomeDoSelo } from "./conjunto.mjs";

const LOCAL = /^(https?|postgres(ql)?):\/\/([^@/]*@)?(127\.0\.0\.1|localhost)[:/]/;
export const alvoLocal = (u) => LOCAL.test(String(u ?? ""));
/** Linhas de cada tabela dentro do dump em texto: { "public.payments": { n, h } } (h = resumo das linhas ordenadas). */
export function retratoDoTexto(txt) {
  const out = {}; let t = null, ls = [], cols = "";
  for (const l of txt.split("\n")) {
    if (t === null) { const m = /^COPY (\S+) \((.*)\) FROM stdin;$/.exec(l); if (m) { t = m[1].replace(/"/g, ""); cols = m[2]; ls = []; } }
    else if (l === "\\.") { out[t] = { n: ls.length, h: createHash("sha256").update(ls.sort().join("\n")).digest("hex"), cols }; t = null; }
    else ls.push(l);
  }
  return out;
}
/** Diferenças entre o dump e o restaurado, só para as tabelas pedidas. */
export const comparar = (a, b, tabelas) => tabelas.filter((t) => !a[t] || !b[t] || a[t].n !== b[t].n || a[t].h !== b[t].h).map((t) => `${t}: ${a[t]?.n ?? "ausente"} → ${b[t]?.n ?? "ausente"}`);

/** ((a AND b) AND c) e (a AND b AND c) são a mesma condição: o PostgreSQL as escreve de um jeito antes e de outro depois de restaurar. Só tira o parêntese de um grupo AND dentro de AND (ou OR dentro de OR); a mistura dos dois fica intacta. */
export function aplainar(txt) {
  let i = 0;
  const grupo = (raiz) => {                                              // devolve { ops: [texto], op: "AND" | "OR" | null }
    const ops = [""], juntas = new Set();
    const poe = (t) => { ops[ops.length - 1] += t; };
    const filhos = [];
    while (i < txt.length) {
      const c = txt[i], q = c === "'" || c === '"' ? c : null;
      if (q) { let j = i + 1; while (j < txt.length && (txt[j] !== q || txt[j + 1] === q)) j += txt[j] === q ? 2 : 1; poe(txt.slice(i, j + 1)); i = j + 1; continue; }
      if (c === ")" && !raiz) { i++; break; }
      if (c === "(") { i++; const g = grupo(false), t = `(${g.ops.join(` ${g.op} `)})`; filhos.push({ k: ops.length - 1, ini: ops.at(-1).length, t, g }); poe(t); continue; }
      const m = /^ (AND|OR) /.exec(txt.slice(i, i + 5)); if (m) { juntas.add(m[1]); ops.push(""); i += m[0].length; continue; }
      poe(c); i++;
    }
    const op = juntas.size === 1 ? [...juntas][0] : null;
    if (juntas.size > 1) return { ops: [ops.join(" & ")], op: null };     // não acontece no texto do PostgreSQL (ele sempre separa com parênteses); se acontecer, não simplifica
    if (op && !raiz) return { ops: ops.flatMap((o, k) => { const f = filhos.find((x) => x.k === k && x.ini === 0 && x.t === o); return f && f.g.op === op ? f.g.ops : [o]; }), op };
    return { ops: raiz && op ? [ops.join(` ${op} `)] : ops, op: raiz ? null : op };
  };
  return grupo(true).ops.join("");
}
const TRAVA_DO_LIVRO = /livro-raz|registro financeiro/i;
/** O que a ORIGEM barra em cada livro, lido do esquema copiado: a prova é de que a restauração devolve a produção como ela era, inclusive antes da 0238.
 *  Não vira desculpa: o livro da plataforma tem trava desde a 0088 e o das casas a partir da 0238; se a migration está no histórico e a trava não está no esquema, reprova. */
export function travasDosLivros(esquema, complementos) {
  const travas = {}, faltas = [], avisos = [], tem = (m) => new RegExp(`^insert into supabase_migrations.*'${m}`, "m").test(complementos);
  for (const [t, ops] of [["public.ledger_entries", ["update", "delete", "truncate"]], ["public.platform_ledger_entries", ["update", "delete", "truncate"]]]) {
    const na = new Set([...esquema.matchAll(/^CREATE TRIGGER \S+ BEFORE ([A-Z ]+) ON (\S+) FOR EACH (?:ROW|STATEMENT) EXECUTE FUNCTION public\.(?:ledger_imutavel|platform_billing_immutable)\(\);$/gm)].filter((m) => m[2] === t).flatMap((m) => m[1].toLowerCase().split(" or "))); travas[t] = ops.filter((o) => na.has(o));
    for (const o of ops.filter((x) => !na.has(x))) { const devia = tem("0238") || (t === "public.platform_ledger_entries" && o !== "truncate"); (devia ? faltas : avisos).push(devia ? `${t}: a origem devia barrar ${o} e não barra` : `${t}: a origem ainda não barra ${o} (migration dos livros imutáveis pendente); restaurado igual à origem`); }
  }
  return { travas, faltas, avisos };
}
/** Objetos de um esquema em texto (pg_dump -s): { "FUNCTION abrir(uuid)": resumo do corpo }. Só do schema pedido; dono e comentários ficam de fora. */
export function objetosDoEsquema(txt, schema = "public") {
  const out = {}, re = /^-- Name: (.*?); Type: ([A-Z ]+); Schema: (\S+); Owner: .*$/gm, marcas = [...txt.matchAll(re)];
  marcas.forEach((m, i) => {
    if (m[3] !== schema || m[2] === "SCHEMA" || m[2] === "COMMENT") return;
    const corpo = txt.slice(m.index + m[0].length, marcas[i + 1]?.index ?? txt.length).split("\n").filter((l) => l.trim() && !l.startsWith("--") && !/^\\(un)?restrict /.test(l) && !/ OWNER TO /.test(l));
    if (m[2] === "TABLE" || m[2] === "CONSTRAINT") corpo.forEach((l, k) => { if (/ CHECK \(/.test(l)) corpo[k] = aplainar(l); });
    if (m[2] === "ACL") corpo.sort();                                  // a ordem dos GRANTs não muda a permissão
    out[`${m[2]} ${m[1]}`] = createHash("sha256").update(corpo.join("\n")).digest("hex");
  });
  return out;
}
async function ensaio(E) {
  let bad = 0; const itens = []; const ok = (crit, nome, c, det = "") => { itens.push({ criterio: crit, nome, ok: !!c, detalhe: String(det).slice(0, 400) }); console.log(E.ENSAIO_LOG_PUBLICO === "true" ? `${c ? "PASS" : "FAIL"} [${crit}] ${nome.replace(/\d+/g, "#")}` : `${c ? "PASS" : "FAIL"} [${crit}] ${nome}${det !== "" ? " — " + String(det).slice(0, 400) : ""}`); if (!c) bad++; return !!c; };
  if (!alvoLocal(E.RESTAURAR_DB_URL) || !alvoLocal(E.RESTAURAR_S3_ENDPOINT)) { console.error("Recusado: o ensaio só restaura em 127.0.0.1/localhost."); return 2; }
  const env = { ...E, PGTZ: "UTC" }, cmd = (c, a, input, amb = env) => { const r = spawnSync(c, a, { env: amb, input, encoding: "utf8", maxBuffer: 1 << 30 }); return { ok: !r.error && r.status === 0, out: r.stdout ?? "", err: r.error?.message ?? r.stderr ?? "" }; };
  const falta = ["BACKUP_RCLONE_REMOTE", "BACKUP_AGE_KEY_FILE", ...(E.BACKUP_ESPELHO_DIR ? [] : ["BACKUP_DEST_ENDPOINT", "BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_DEST_SECRET_ACCESS_KEY"])].filter((k) => !E[k]); if (falta.length) { console.error(`Falta: ${falta.join(", ")}`); return 2; }
  const aqui = new URL(".", import.meta.url).pathname, D = E.ENSAIO_DIR ?? "/tmp/ensaio-restauracao"; mkdirSync(D, { recursive: true }); chmodSync(D, 0o700);
  const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex"), remote = E.BACKUP_RCLONE_REMOTE.replace(/\/+$/, ""), t0 = Date.now(), rel = { inicio: new Date(t0).toISOString() };
  const fim = () => { rel.itens = itens; rel.aprovado = bad === 0; const p = join(D, "relatorio.json"); writeFileSync(p, JSON.stringify(rel, null, 1)); console.log(`\n${itens.length - bad}/${itens.length} verificações passaram — ${bad ? "REPROVADO" : "APROVADO"}\nrelatório (sem dados pessoais): ${p}`); return bad ? 1 : 0; };
  // 1) UM conjunto selado: os nomes e os hashes vêm do selo (conjunto.mjs); nada é procurado por horário
  const l = cmd("rclone", ["lsjson", "-R", "--files-only", `${remote}/manifest`]); const { execucao } = escolher((l.ok ? JSON.parse(l.out || "[]") : []).map((x) => `manifest/${x.Path}`), []);
  if (!ok("B1", "destino acessível e com conjunto completo", execucao, l.err.slice(0, 200))) return fim();
  if (!ok("B1", "manifesto baixado", cmd("rclone", ["copyto", `${remote}/${nomeDoSelo(execucao)}`, join(D, "manifest.json")]).ok)) return fim();
  let man, motivo = ""; try { man = conferirSelo(JSON.parse(readFileSync(join(D, "manifest.json"), "utf8")), execucao); } catch (e) { motivo = e.message; }
  if (!ok("B1", "o selo descreve um conjunto inteiro da mesma execução", man, motivo)) return fim();
  const p = (k) => join(D, `${k}.aberto`); rel.backup = man.quando; rel.execucao = execucao;
  const la = cmd("rclone", ["copyto", `${remote}/${man.arquivos.nome}`, join(D, "arquivos.json")]); try { if (!la.ok) throw new Error(la.err); conferirArquivos(readFileSync(join(D, "arquivos.json")), man); motivo = ""; } catch (e) { motivo = e.message; }
  if (!ok("B2", "a lista de arquivos do Storage é a selada e é da mesma execução do banco", !motivo, motivo)) return fim();
  for (const [k, x] of Object.entries(man.partes)) {
    const c = cmd("rclone", ["copyto", `${remote}/${x.nome}`, join(D, `${k}.age`)]); if (!ok("B2", `${k}: é o pedaço selado desta execução`, c.ok && sha(join(D, `${k}.age`)) === x.cifrado_sha256, c.err)) return fim();
    const d = cmd("age", ["-d", "-i", E.BACKUP_AGE_KEY_FILE, "-o", p(k), join(D, `${k}.age`)]);
    if (!ok("B3", `${k}: baixado e decifrado com a chave privada`, d.ok, d.err.slice(0, 200))) return fim();
  }
  if (!ok("B2", "sha256 dos três arquivos igual ao do manifesto", sha(p("db")) === man.dump_sha256 && sha(p("schema")) === man.schema_sha256 && sha(p("complementos")) === man.complementos_sha256)) return fim();
  const indice = cmd("pg_restore", ["-l", p("db")]).out; ok("B1", "o dump lista public, auth e storage", ["TABLE DATA public ", "TABLE DATA auth users", "TABLE DATA storage objects"].every((x) => indice.includes(x)), `${man.dump_bytes} bytes`);
  // 2) restauração, na ordem oficial
  const rp = (f) => cmd("node", [join(aqui, "restaurar_projeto.mjs"), p("db"), p("complementos"), f]);
  const b = rp("banco"); if (!ok("B4", "banco restaurado como postgres, sem superusuário", b.ok, (b.out + b.err).trim())) return fim();
  const s = cmd("node", [join(aqui, "storage_bytes.mjs"), "restaurar", `${man.prefixo ? man.prefixo + "/" : ""}${man.arquivos.nome}`], undefined, { ...env, BACKUP_ESPELHO_PREFIXO: man.prefixo }); ok("B9", "arquivos decifrados, conferidos (sha256) e reenviados pela API S3", s.ok, (s.out + s.err).trim().split("\n")[0]);
  const o = rp("donos"); ok("B9", "todo registro de arquivo tem o arquivo; donos e datas devolvidos", o.ok, (o.out + o.err).trim());
  rel.rto_segundos = Math.round((Date.now() - t0) / 1000);
  // 3) conferência: dump × restaurado, linha a linha
  const T = (url) => cmd("pg_dump", ["--data-only", "--schema=public", "--schema=auth", "--schema=storage", url]), A = retratoDoTexto(cmd("pg_restore", ["--data-only", "-f", "-", p("db")]).out), R = retratoDoTexto(T(E.RESTAURAR_DB_URL).out);
  const pub = Object.keys(A).filter((t) => t.startsWith("public.")), dif = comparar(A, R, pub), linhas = pub.reduce((n, t) => n + A[t].n, 0);
  ok("B5", `conteúdo idêntico em todas as tabelas public (${pub.length} tabelas, ${linhas} linhas)`, pub.length > 100 && linhas > 0 && !dif.length, dif.slice(0, 12).join("; "));
  const psql = (q) => { const r = cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", E.RESTAURAR_DB_URL], q); if (!r.ok) throw new Error(r.err.slice(0, 300)); return r.out.trim(); };
  for (const t of ["auth.users", "auth.identities", "auth.mfa_factors", "storage.objects"]) ok("B5", `${t}: mesma contagem`, A[t] && Number(psql(`select count(*) from ${t}`)) === A[t].n, `${A[t]?.n}`);
  // contas: todas as colunas copiadas (inclusive o resumo da senha), linha a linha: provar isto é provar que cada pessoa entra com a senha de antes
  for (const t of ["auth.users", "auth.identities", "auth.mfa_factors"]) { const x = A[t] ? cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", E.RESTAURAR_DB_URL], `copy (select ${A[t].cols} from ${t}) to stdout`) : { ok: false, out: "" }; const ls = x.out.split("\n").filter(Boolean).sort(); ok("B5", `${t}: linhas idênticas, coluna a coluna`, x.ok && createHash("sha256").update(ls.join("\n")).digest("hex") === A[t].h, x.err); }
  for (const t of ["public.ledger_entries", "public.platform_ledger_entries"]) ok("B6", `${t}: mesmas linhas e mesmo resumo`, A[t] && A[t].h === R[t]?.h, `${A[t]?.n} linhas, ${A[t]?.h.slice(0, 16)}`);
  // livros: cada operação que a origem barra tem de continuar barrada, provado tentando (e desfazendo)
  const tv = travasDosLivros(readFileSync(p("schema"), "utf8"), readFileSync(p("complementos"), "utf8")); for (const f of tv.faltas) ok("B6", f, false);
  for (const [t, ops] of Object.entries(tv.travas)) for (const op of ops) { if (op !== "truncate" && !A[t]?.n) continue; const r = cmd("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", E.RESTAURAR_DB_URL], `begin; ${{ update: `update ${t} set id = id`, delete: `delete from ${t}`, truncate: `truncate ${t}` }[op]}; rollback;`); ok("B6", `${t} continua imutável: ${op} recusado pela trava`, !r.ok && TRAVA_DO_LIVRO.test(r.err), r.err); }
  rel.avisos = tv.avisos; for (const x of tv.avisos) console.log(`AVISO [B6] ${x}`);
  // 4) o que o dump não leva e os complementos devolvem
  const comp = readFileSync(p("complementos"), "utf8"), n = (re) => (comp.match(re) ?? []).length;
  for (const [nome, esp, q] of [
    ["gatilhos em auth.users", n(/^drop trigger if exists .* on auth\.users;/gm), "select count(*) from pg_trigger t join pg_proc f on f.oid=t.tgfoid where tgrelid='auth.users'::regclass and not tgisinternal and f.pronamespace='public'::regnamespace"],
    ["políticas do Storage", n(/^drop policy if exists .* on storage\./gm), "select count(*) from pg_policies where schemaname='storage'"],
    ["rotinas", n(/^select cron\.alter_job\(/gm), "select count(*) from cron.job"],
    ["histórico de migrations", n(/^insert into supabase_migrations/gm), "select count(*) from supabase_migrations.schema_migrations"]]) { const v = Number(psql(q)); ok("B7", `${nome}: ${esp} no backup, ${v} no restaurado`, esp > 0 && v === esp); }
  ok("B7", "rotinas voltaram desligadas", psql("select count(*) from cron.job where active") === "0");
  ok("B7", "RLS: mesmas tabelas protegidas que no esquema copiado", Number(psql("select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r' and relrowsecurity")) === (readFileSync(p("schema"), "utf8").match(/^ALTER TABLE public\.\S+ ENABLE ROW LEVEL SECURITY;$/gm) ?? []).length);
  // definição de cada objeto do public: funções, políticas, gatilhos, índices, restrições, visões e permissões
  const eA = objetosDoEsquema(readFileSync(p("schema"), "utf8")), eR = objetosDoEsquema(cmd("pg_dump", ["-s", "--schema=public", "--schema=storage", E.RESTAURAR_DB_URL]).out), tipos = {};
  for (const k of new Set([...Object.keys(eA), ...Object.keys(eR)])) { const t = /^[A-Z ]+(?= )/.exec(k)[0].trim().split(" ").slice(0, 2).join(" "), g = (tipos[k.startsWith("ROW SECURITY") ? "RLS" : /^(FK )?CONSTRAINT/.test(k) ? "CONSTRAINT" : t.split(" ")[0]] ??= { n: 0, dif: [] }); g.n++; if (eA[k] !== eR[k]) g.dif.push(`${k}${eA[k] ? (eR[k] ? " (difere)" : " (falta)") : " (a mais)"}`); }
  for (const t of ["FUNCTION", "POLICY", "TRIGGER", "TABLE", "INDEX", "CONSTRAINT", "ACL"]) ok("B7", `definições iguais: ${t}`, tipos[t]?.n > 0 && !tipos[t].dif.length, tipos[t]?.dif.length ? tipos[t].dif.slice(0, 6).join("; ") : `${tipos[t]?.n ?? 0}`);
  const outros = Object.entries(tipos).filter(([t]) => !["FUNCTION", "POLICY", "TRIGGER", "TABLE", "INDEX", "CONSTRAINT", "ACL"].includes(t)); ok("B7", "definições iguais: demais objetos", !outros.some(([, g]) => g.dif.length), outros.flatMap(([, g]) => g.dif).slice(0, 6).join("; "));
  // CPF/CNPJ das casas: cifrados no banco com a chave `tax_id_key` do cofre, que NÃO vai no backup. Sem ela guardada à parte, voltam ilegíveis para sempre.
  const docs = Number(psql("select count(*) from public.house_tax_ids where doc_enc is not null"));
  if (!docs) ok("B7", "CPF/CNPJ das casas: nenhum cadastrado, nada a decifrar", true);
  else if (!E.ENSAIO_TAX_ID_KEY) ok("B7", "CPF/CNPJ das casas abrem com a chave guardada", false, `NÃO FEITO: ${docs} documento(s) dependem da chave tax_id_key do cofre (ENSAIO_TAX_ID_KEY)`);
  else ok("B7", "CPF/CNPJ das casas abrem com a chave guardada", cmd("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", E.RESTAURAR_DB_URL], `\\getenv k ENSAIO_TAX_ID_KEY\nselect count(pgp_sym_decrypt(doc_enc, :'k')) from public.house_tax_ids where doc_enc is not null;`).out.trim() === String(docs), `${docs} documento(s)`);
  // 5) arquivos × registros (importado só aqui: o cliente S3 não existe onde só rodam os testes unitários)
  const { conferirMetadados, criarCliente } = await import("./storage_bytes.mjs");
  const obj = JSON.parse(psql("select coalesce(json_agg(json_build_object('bucket_id',bucket_id,'name',name,'size',(metadata->>'size')::bigint)),'[]') from storage.objects"));
  const cm = await conferirMetadados({ alvo: criarCliente({ endpoint: E.RESTAURAR_S3_ENDPOINT, accessKeyId: E.RESTAURAR_S3_ACCESS_KEY_ID, secretAccessKey: E.RESTAURAR_S3_SECRET_ACCESS_KEY, region: E.RESTAURAR_S3_REGION || "us-east-1" }), linhas: obj });
  ok("B9", "cada registro abre no armazenamento com o tamanho certo", cm.ok === obj.length && !cm.faltando.length && !cm.tamanhoDiferente.length, `${cm.ok}/${obj.length}`);
  // 6) entrar com uma conta real, no Auth e na API locais (a senha nunca é gravada nem impressa)
  // na nuvem ninguém digita a própria senha: as contas já foram provadas idênticas (B5); aqui uma delas recebe uma senha descartável SÓ neste ambiente, para provar Auth + API + RLS
  if (E.ENSAIO_LOGIN_TEMPORARIO === "true" && alvoLocal(E.RESTAURAR_API_URL)) {
    const u = JSON.parse(psql("select coalesce((select json_build_object('id', u.id, 'email', u.email) from auth.users u join public.profiles p on p.id = u.id where u.email is not null and u.email_confirmed_at is not null and u.deleted_at is null and coalesce(u.banned_until, now()) <= now() and not exists (select 1 from auth.mfa_factors f where f.user_id = u.id) order by u.created_at limit 1), '{}')"));
    const senha = randomBytes(24).toString("base64url"), k = E.RESTAURAR_SERVICE_KEY, r = u.id ? await fetch(`${E.RESTAURAR_API_URL}/auth/v1/admin/users/${u.id}`, { method: "PUT", headers: { apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json" }, body: JSON.stringify({ password: senha }) }) : { ok: false };
    if (ok("B8", "o Auth restaurado reconhece uma conta real (senha descartável, só neste ambiente)", r.ok, r.status)) E = { ...E, ENSAIO_LOGIN_EMAIL: u.email, ENSAIO_LOGIN_SENHA: senha };
  }
  if (!E.ENSAIO_LOGIN_EMAIL || !E.ENSAIO_LOGIN_SENHA || !alvoLocal(E.RESTAURAR_API_URL)) ok("B8", "login e leitura protegida por RLS", false, "NÃO FEITO: informe ENSAIO_LOGIN_EMAIL, ENSAIO_LOGIN_SENHA e RESTAURAR_API_URL (local)");
  else {
    const h = { apikey: E.RESTAURAR_ANON_KEY, "Content-Type": "application/json" }, j = (r) => r.json().catch(() => null);
    const t = await j(await fetch(`${E.RESTAURAR_API_URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: h, body: JSON.stringify({ email: E.ENSAIO_LOGIN_EMAIL, password: E.ENSAIO_LOGIN_SENHA }) }));
    if (ok("B8", "a conta entra e recebe sessão", !!t?.access_token)) {
      const eu = await j(await fetch(`${E.RESTAURAR_API_URL}/rest/v1/profiles?select=id&id=eq.${t.user.id}`, { headers: { ...h, Authorization: `Bearer ${t.access_token}` } })); ok("B8", "logada, a conta lê o próprio perfil", eu?.length === 1);
    }
    const v = await fetch(`${E.RESTAURAR_API_URL}/rest/v1/payments?select=id`, { headers: h }), vj = await j(v); ok("B8", "visitante não lê pagamentos", v.status >= 400 || vj?.length === 0, v.status);
  }
  // 7) tempos
  rel.rpo_minutos = Math.round((t0 - Date.parse(man.quando)) / 60000); const rpoMax = Number(E.ENSAIO_RPO_MAX_MIN || 90), rtoMax = Number(E.ENSAIO_RTO_MAX_MIN || 60);
  ok("B10", `RPO observado ≤ ${rpoMax} min`, rel.rpo_minutos <= rpoMax, `${rel.rpo_minutos} min (idade da cópia no início do ensaio)`);
  ok("B10", `RTO observado ≤ ${rtoMax} min`, rel.rto_segundos <= rtoMax * 60, `${rel.rto_segundos} s (baixar, decifrar e restaurar; sem contar funções, segredos e webhooks)`);
  return fim();
}
if (process.argv[1]?.endsWith("ensaio_restauracao.mjs")) process.exit(await ensaio(process.env).catch((e) => { console.log(process.env.ENSAIO_LOG_PUBLICO === "true" ? "::error::o ensaio parou por erro inesperado (detalhe não exibido: log público)" : `::error::${String(e.message ?? e).replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***").slice(0, 400)}`); return 1; }));
