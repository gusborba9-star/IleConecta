// Backup HORÁRIO do projeto Supabase para fora do provedor (meta de RPO 1 h no plano Free, melhor esforço). Roda no GitHub Actions (workflow backup-horario).
// Camadas SEPARADAS: (1) dump lógico do PostgreSQL (schemas public + auth + storage = dados, Auth e METADADOS do Storage); (2) esquema com permissões (GRANT/RLS) em texto;
// (3) BYTES dos arquivos do Storage (cópia só-acrescenta, via API S3 do Supabase). Tudo criptografado com `age` ANTES de sair do runner (chave pública; a privada fica só com o proprietário).
// Destino: Backblaze B2 com versões e trava por arquivo (b2.mjs, destino.mjs). A chave usada aqui não consegue apagar versão nenhuma: a limpeza só esconde, e a regra do bucket apaga dias depois.
// Segredos entram só por variável de ambiente e nunca são impressos. Sem configuração completa, NÃO faz nada e diz o que falta.
// Uso: node scripts/backup/backup_horario.mjs            (executa)    |   node scripts/backup/backup_horario.mjs --selftest   (sem rede e sem segredos)
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { destinatarios, argsDe } from "./destinatarios.mjs";
import { join } from "node:path";
import { FOLGA_RELOGIO, novaExecucao, nomeDaParte, nomeDoSelo, nomeDosArquivos, prefixoDoRemoto, conferirSelo, escolher, paraApagar, quandoDe, sha256, execucaoDe } from "./conjunto.mjs";
import { LIMITE_MIN } from "../../infra/vigia/ritmo.js";
import { CONJUNTO, classificar, regiaoDe } from "./b2.mjs";

export const ATRASO_MAX_MIN = LIMITE_MIN;
const OBRIGATORIAS = ["BACKUP_DB_URL", "BACKUP_AGE_RECIPIENT", "BACKUP_RCLONE_REMOTE", "BACKUP_DEST_ENDPOINT", "BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_DEST_SECRET_ACCESS_KEY"];
const STORAGE = ["BACKUP_S3_ENDPOINT", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY"];

/** O que falta para o backup rodar (nomes só, nunca valores). */
export function faltando(env) {
  const f = OBRIGATORIAS.filter((k) => !String(env[k] ?? "").trim());
  if (env.BACKUP_AGE_RECIPIENT && !destinatarios(env.BACKUP_AGE_RECIPIENT)) f.push("BACKUP_AGE_RECIPIENT (formato age1… inválido: use a chave PÚBLICA)");
  if (env.BACKUP_DB_URL && !/^postgres(ql)?:\/\//.test(String(env.BACKUP_DB_URL).trim())) f.push("BACKUP_DB_URL (formato inválido)");
  if (env.BACKUP_DEST_ENDPOINT) try { regiaoDe(env.BACKUP_DEST_ENDPOINT); } catch { f.push("BACKUP_DEST_ENDPOINT (esperado https://s3.<região>.backblazeb2.com)"); }
  return f;
}
export const storageConfigurado = (env) => STORAGE.every((k) => String(env[k] ?? "").trim());

/** Idade em minutos da última cópia CONCLUÍDA (selada); null se não há nenhuma. */
export function idadeDaUltimaMin(selos, agora) { const e = escolher(selos, []).execucao; return e ? Math.round((agora.getTime() - quandoDe(e)) / 60000) : null; }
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
/** Linhas do índice do dump que entram no esquema: tudo menos o Auth (o mesmo recorte de `pg_dump -s --schema=public --schema=storage`). */
export const semAuth = (indice) => String(indice).split("\n").filter((l) => /^\d+; /.test(l) && !/^\d+; \d+ \d+ (?:[A-Z][A-Z ]*? auth |[A-Z][A-Z ]*? - (?:SCHEMA )?auth )/.test(l)).join("\n") + "\n";
/** Esquema em texto tirado do PRÓPRIO dump, sem ler o banco de novo: metade da saída de dados (a cota do Supabase é do projeto inteiro) e as duas peças são do mesmo instante. */
export function esquemaDoDump(dump, saida) {
  const lista = `${saida}.lista`; writeFileSync(lista, semAuth(run("pg_restore", ["-l", dump]))); run("pg_restore", ["-s", "-L", lista, "-f", saida, dump]); rmSync(lista, { force: true });
  if (!/^CREATE TABLE public\./m.test(readFileSync(saida, "utf8"))) throw new Error("esquema vazio: abortado");
}
export function cifrar(arquivoIn, arquivoOut, recipient) { run("age", [...argsDe(recipient), "-o", arquivoOut, arquivoIn]); }

/** Fecha a janela do banco pela própria credencial (backup_ops.encerrar só sabe REDUZIR acesso) e, já com o login desligado, derruba as sessões do papel, inclusive esta:
 *  sem isso o pooler guardaria a conexão e a entregaria a quem entrasse logo depois. Se não der, a janela vence sozinha e a guarda do banco derruba o que sobrar. */
export function encerrarJanela(env, ok) {
  const marca = env.BACKUP_JANELA_MARCA;
  if (env.BACKUP_JANELA !== "true") return null;
  if (marca && existsSync(marca)) { console.log("janela do banco já encerrada por esta execução"); return true; }   // não tenta entrar à toa: recusas repetidas fazem o pooler bloquear o endereço
  const r = spawnSync("psql", ["-X", "-q", "-At", "-c", "set default_transaction_read_only = off", "-c", `select backup_ops.encerrar(${ok ? "true" : "false"})`,
    "-c", "select pg_terminate_backend(pid) from pg_stat_activity where usename = current_user and pid <> pg_backend_pid()",
    "-c", "select pg_terminate_backend(pg_backend_pid())", "-d", env.BACKUP_DB_URL], { env: { ...env, PGCONNECT_TIMEOUT: "15" }, encoding: "utf8", timeout: 30000 });
  const fechou = /^ENCERRADA$/m.test(String(r.stdout)), recusada = !fechou && /not permitted to log in|password authentication failed|invalid secret|SASL/i.test(String(r.stderr)) && !/CIRCUITBREAKER/.test(String(r.stderr));
  console.log(fechou ? "janela do banco encerrada" : recusada ? "janela do banco já estava fechada: a credencial não entra" : "::warning::não foi possível encerrar a janela agora; ela vence sozinha e o banco derruba as sessões");
  if (marca && (fechou || recusada)) writeFileSync(marca, "");
  return fechou || recusada;
}
const soma = (a) => a.sobrepostas + a.escondidas + a.futuras;
async function executar(env) {
  const falta = faltando(env);
  const exigir = env.BACKUP_EXIGIR_COMPLETO === "true";   // no workflow é sempre true: cópia que não aconteceu, ou sem os arquivos, não pode terminar verde
  if (exigir && !storageConfigurado(env)) falta.push(...STORAGE.filter((k) => !String(env[k] ?? "").trim()));
  if (falta.length && exigir) { console.log(`::error::Backup NÃO executado. Falta: ${falta.join(", ")}.`); console.log("NAO_CONFIGURADO"); return 1; }
  if (falta.length) { console.log(`::warning::Backup horário NÃO configurado. Falta: ${falta.join(", ")}.`); console.log("NAO_CONFIGURADO"); return 0; }
  const agora = new Date(); const dir = mkdtempSync(join(tmpdir(), "bk-")); const remote = env.BACKUP_RCLONE_REMOTE.replace(/\/+$/, "");
  const execucao = novaExecucao(agora);
  let contido = 0, atrasado = null, bytesFalhou = false, bancoLido = false, adulterado = null, seloSha = null;
  try {
    // 0) destino primeiro: chave, permissões e proteção do bucket conferidas antes de ler o banco. Vigia: a cópia anterior está em dia? (o próprio agendamento do GitHub pode atrasar/pular)
    const { abrirDestino } = await import("./destino.mjs"), d = await abrirDestino(env), selos = (await d.caminhos("manifest/")).filter((x) => !(quandoDe(execucaoDe(x) ?? "") > agora.getTime() + FOLGA_RELOGIO)), m = idadeDaUltimaMin(selos, agora);
    if (m === null) console.log("primeira execução: nenhuma cópia anterior"); else if (m > ATRASO_MAX_MIN) atrasado = m;
    const primeiroDoDia = !selos.some((x) => execucaoDe(x)?.startsWith(execucao.slice(0, 11)));   // é o conjunto que a limpeza guarda por 30 dias: a trava acompanha
    // trava: no workflow a credencial precisa ser o papel só de leitura (supabase/ops/papel_backup_leitura.sql)
    if (env.BACKUP_EXIGIR_SOMENTE_LEITURA === "true") { const x = run("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", SQL_EXCESSOS, "-d", env.BACKUP_DB_URL]).trim(); if (x) throw new Error(`credencial do banco com privilégio além da leitura (${x}): use o papel backup_leitura`); }
    // 1) dump lógico (dados + Auth + metadados do Storage) e 2) esquema com permissões
    const dump = join(dir, "db.dump"), esq = join(dir, "schema.sql");
    run("pg_dump", ["-Fc", "--no-owner", "--schema=public", "--schema=auth", "--schema=storage", ...AUTH_SEM_DADOS.map((t) => `--exclude-table-data=auth.${t}`), "-f", dump, env.BACKUP_DB_URL]);
    if (statSync(dump).size < 10000) throw new Error("dump suspeitosamente pequeno: abortado");
    // complementos: o que um projeto novo não recebe do dump (gatilhos em auth.users, políticas do Storage, Realtime, rotinas, histórico) — ver complementos.sql
    const comp = join(dir, "complementos.out.sql");
    const linhas = run("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", new URL("./complementos.sql", import.meta.url).pathname, "-d", env.BACKUP_DB_URL]);
    conferirComplementos(linhas); writeFileSync(comp, linhas);
    bancoLido = true; encerrarJanela(env, true);   // o banco não é mais necessário: o acesso acaba aqui, antes de enviar qualquer coisa
    esquemaDoDump(dump, esq);
    const man = { versao: 2, execucao, travado: true, prefixo: prefixoDoRemoto(remote), partes: {}, arquivos: null, quando: agora.toISOString(), dump_sha256: sha(dump), dump_bytes: statSync(dump).size, schema_sha256: sha(esq), complementos_sha256: sha(comp), versao_pg_dump: run("pg_dump", ["--version"]).trim() };
    for (const [arq, pref] of [[dump, "db"], [esq, "schema"], [comp, "complementos"]]) { const enc = join(dir, `${pref}.enc`); cifrar(arq, enc, env.BACKUP_AGE_RECIPIENT); const nome = nomeDaParte(pref, execucao), g = await d.enviar(nome, readFileSync(enc), { agora, primeiroDoDia }); man.partes[pref] = { nome, cifrado_sha256: sha(enc), versao_id: g.versao }; }
    // 3) bytes dos arquivos do Storage (cópia append-only com manifesto e verificação: scripts/backup/storage_bytes.mjs); falha aqui reprova a execução, mas depois do dump
    if (storageConfigurado(env)) {
      const saida = join(dir, "arquivos.json"), r = spawnSync("node", [new URL("./storage_bytes.mjs", import.meta.url).pathname, "backup"], { env: { ...env, BACKUP_EXECUCAO: execucao, BACKUP_ARQUIVOS_SAIDA: saida, BACKUP_TRAVAR: "true", BACKUP_DB_URL: "" }, encoding: "utf8", maxBuffer: 1 << 26 });
      console.log(String(r.stdout ?? "").trim().split("\n").slice(-25).join("\n")); if (r.status !== 0) { console.log(`::error::Cópia dos bytes do Storage falhou (código ${r.status}): ${String(r.stderr ?? "").replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***").slice(0, 200)}`); bytesFalhou = true; }
      else { man.arquivos = JSON.parse(readFileSync(saida, "utf8")); if (man.arquivos.nome !== nomeDosArquivos(execucao)) throw new Error("a lista de arquivos do Storage não é desta execução"); }
    } else console.log("::warning::Bytes do Storage NÃO copiados: faltam BACKUP_S3_ENDPOINT / BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY (os metadados vão no dump; os arquivos não).");
    // 4) SELO: só agora o conjunto passa a existir para a restauração
    if (!bytesFalhou) {
      man.terminou = new Date().toISOString(); if (man.arquivos) conferirSelo(man, execucao);
      const selo = Buffer.from(JSON.stringify(man)); await d.enviar(nomeDoSelo(execucao), selo, { agora, primeiroDoDia }); seloSha = sha256(selo);
    } else console.log("::error::Execução NÃO selada: os arquivos do Storage não foram copiados por inteiro; a restauração vai ignorá-la.");
    // limpeza, por conjunto: ESCONDE o vencido (dá para desfazer até a regra do bucket apagar, 7 dias depois). Só depois de uma cópia nova e selada; se alguma listagem falhar, nada é tocado
    let naoEscondeu = 0;
    if (!bytesFalhou) {
      let l = []; try { const vs = (await Promise.all(CONJUNTO.map(d.versoes))).flat(), escondidos = new Set(vs.filter((v) => v.marcador && v.atual).map((v) => v.chave)); l = paraApagar([...new Set(vs.map((v) => v.chave))], agora).filter((x) => !escondidos.has(x)); } catch { console.log("::warning::Limpeza adiada: o destino não pôde ser listado por inteiro."); }
      for (const p of l) try { await d.esconder(p); } catch (e) { if (classificar(e) !== "ausente") naoEscondeu++; }
      // arquivos que saíram da origem: uma vez por dia, com freio
      let usados = null; if (man.arquivos) try {
        if (primeiroDoDia) { const a = await d.limparArquivos(agora, { liberar: env.BACKUP_LIBERAR_LIMPEZA === "true" }); usados = a.usados; if (a.escondidos) console.log(`limpeza: ${a.escondidos} arquivo(s) que nenhuma cópia guardada usa`); naoEscondeu += a.falhas; contido = a.freio; } else usados = await d.usados(man.arquivos.nome, man.arquivos.versao_id);
      } catch { console.log("::warning::Limpeza dos arquivos adiada: não foi possível ler todas as cópias guardadas."); }
      try { adulterado = await d.vigiar(agora, usados); } catch { console.log("::warning::Não foi possível conferir se alguém mexeu nas cópias antigas."); }
    }
    if (naoEscondeu) console.log(`::warning::Limpeza: ${naoEscondeu} arquivo(s) vencido(s) continuam no destino. O backup de agora está íntegro.`);
    if (!bytesFalhou) console.log(`backup concluído ${man.quando}: dump ${man.dump_bytes} bytes, sha256 ${man.dump_sha256.slice(0, 12)}…`);
  } finally { rmSync(dir, { recursive: true, force: true }); if (!bancoLido) encerrarJanela(env, false); }
  // resumo sem dado nenhum do projeto, para as evidências (scripts/backup/nuvem/evidencia.mjs)
  if (env.BACKUP_RESUMO_FILE) writeFileSync(env.BACKUP_RESUMO_FILE, JSON.stringify({ execucao, quando: agora.toISOString(), terminou: new Date().toISOString(), completa: !bytesFalhou, anterior_min: atrasado, selo_sha256: seloSha, alertas: adulterado ? soma(adulterado) + (contido ? 1 : 0) : null }));
  if (bytesFalhou) return 1;
  if (adulterado && soma(adulterado) > 0) { console.log(`::error::ALERTA DE SEGURANÇA: ${adulterado.escondidas} arquivo(s) escondido(s) e ${adulterado.sobrepostas} gravado(s) por cima e ${adulterado.futuras} conjunto(s) com data futura, e não foi este backup. A cópia de agora está íntegra e as versões originais continuam lá. Trocar a chave de gravação do B2.`); return 1; }
  if (contido) { console.log(`::error::Sumiço em massa: ${contido} arquivo(s) saíram da origem há mais de 30 dias. Nada foi escondido. Se foi você, rode Backup com "liberar_limpeza"; se não, investigar já: as cópias ainda têm tudo.`); return 1; }
  // à mão não há ritmo a cumprir (e a cópia é boa): avisa sem reprovar. Só a agendada fica vermelha por atraso.
  if (atrasado !== null && env.BACKUP_ORIGEM === "manual") console.log(`::warning::a cópia anterior tinha ${atrasado} min; esta é manual e vale normalmente`);
  else if (atrasado !== null) { console.log(`::error::A cópia anterior tinha ${atrasado} min (limite ${ATRASO_MAX_MIN}): o ritmo combinado foi violado. Esta execução já refez a cópia.`); return 1; }
  return 0;
}

function selftest() {
  let bad = 0, total = 0; const ok = (n, c) => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}`); if (!c) bad++; };
  const AGE = "age1" + "q".repeat(58), B2 = { BACKUP_DEST_ENDPOINT: "https://s3.us-west-004.backblazeb2.com", BACKUP_DEST_ACCESS_KEY_ID: "a", BACKUP_DEST_SECRET_ACCESS_KEY: "b" };
  const recusa = (t) => { try { conferirComplementos(t); return false; } catch { return true; } };
  const bom = "drop trigger if exists a on auth.users; x\nselect cron.alter_job(cron.schedule('a'))\ndrop policy if exists p on storage.objects;";
  ok("complementos incompletos (papel sem visão das rotinas, dos gatilhos ou das políticas) reprovam o backup", !recusa(bom) && recusa("") && bom.split("\n").every((l) => recusa(bom.replace(l, ""))));
  ok("sem nada configurado: lista o que falta, só nomes", faltando({}).length === 6);
  ok("duas chaves públicas passam; uma inválida no meio reprova", destinatarios(`${AGE} ${AGE}`)?.length === 2 && destinatarios(`${AGE},age1x`) === null && destinatarios("") === null);
  ok("chave PRIVADA no lugar da pública é recusada", faltando({ BACKUP_DB_URL: "postgres://x", BACKUP_AGE_RECIPIENT: "AGE-SECRET-KEY-1ABC", BACKUP_RCLONE_REMOTE: "d:b" }).some((x) => /inválido/.test(x)));
  ok("configuração completa passa", faltando({ BACKUP_DB_URL: "postgresql://u:p@h/db", BACKUP_AGE_RECIPIENT: AGE, BACKUP_RCLONE_REMOTE: "d:b", ...B2 }).length === 0);
  ok("endereço que não é do B2 é recusado", faltando({ BACKUP_DB_URL: "postgresql://u:p@h/db", BACKUP_AGE_RECIPIENT: AGE, BACKUP_RCLONE_REMOTE: "d:b", ...B2, BACKUP_DEST_ENDPOINT: "https://s3.us-west-004.backblazeb2.com.exemplo.com" }).length === 1);
  ok("Storage só com as 3 variáveis", !storageConfigurado({ BACKUP_S3_ENDPOINT: "x" }) && storageConfigurado({ BACKUP_S3_ENDPOINT: "x", BACKUP_S3_ACCESS_KEY_ID: "a", BACKUP_S3_SECRET_ACCESS_KEY: "b" }));
  const t0 = new Date("2026-12-23T15:07:00Z");
  const id = (dia, h, k = "a") => `${dia}/${h}-${k.repeat(16)}`, todas = (e, selo = true) => [...(selo ? [nomeDoSelo(e)] : []), ...["db", "schema", "complementos"].map((p) => nomeDaParte(p, e))];
  ok("nome da execução em UTC, com sorteio", /^2026-12-23\/150700-[0-9a-f]{16}$/.test(novaExecucao(t0)) && novaExecucao(t0) !== novaExecucao(t0));
  ok("idade da última cópia: só a selada conta", idadeDaUltimaMin([nomeDoSelo(id("2026-12-23", "140000")), nomeDoSelo(id("2026-12-23", "130000"))], t0) === 67 && idadeDaUltimaMin([], t0) === null);
  const L = [...todas(id("2026-12-23", "140000")), ...todas(id("2026-12-20", "001700"), false), ...todas(id("2026-12-20", "031700")), ...todas(id("2026-12-20", "041700")), ...todas(id("2026-11-01", "000000")), ...todas(id("2026-12-23", "130000"), false)], ap = paraApagar(L, t0);
  ok("retenção por conjunto: a execução incompleta das 00h não toma o lugar do primeiro conjunto completo do dia; nada fica pela metade; o selo sai primeiro", ap.length === 11 && !ap.some((x) => /031700|140000|130000/.test(x)) && ap.filter((x) => /001700/.test(x)).length === 3 && ap.slice(0, 2).every((x) => x.startsWith("manifest/")));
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
if (process.argv[1]?.endsWith("backup_horario.mjs")) process.exit(process.argv.includes("--selftest") ? selftest() : process.argv.includes("--encerrar") ? (encerrarJanela(process.env, false), 0) : await executar(process.env).catch((e) => { console.log(`::error::Backup falhou: ${String(e.message ?? e).replace(/postgres(ql)?:\/\/[^\s]+/g, "postgres://***")}`); return 1; }));
