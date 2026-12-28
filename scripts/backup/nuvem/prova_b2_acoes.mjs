// Prova do Backblaze B2 pelo GitHub Actions, sem terminal e SEM a chave mestra. Mesmo bucket descartável, mesma trava de 24 horas e mesmo texto fictício de prova_b2.mjs.
// O proprietário cria, no painel do B2, o bucket e UMA chave restrita a ele; o workflow prova-b2.yml faz o resto:
//   conferir     só leitura: a chave é restrita a este bucket, tem as permissões que faltam provar e nada além; o bucket é privado, com trava, sem retenção padrão
//   iniciar      grava um banco fictício travado, tenta apagar, encurtar e enfraquecer a trava, simula um ataque e restaura
//   acompanhar   antes do vencimento: tenta apagar de novo. Depois: restaura outra vez e mostra que só agora dá para apagar
//   encerrar     esvazia o bucket (recusa se ainda houver trava)
//   confirmar    depois que o proprietário apaga o bucket e a chave no painel: confere que nada mais responde
// A chave chega só por variável de ambiente (segredo do ambiente prova-b2). Não aceita a chave mestra nem chave que alcance outro bucket. Não toca em Supabase, Vercel, Stripe nem no backup definitivo.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TRAVA_MODO, classificar, entrar, explicar, originais, regiaoDe } from "../b2.mjs";
import * as S from "@aws-sdk/client-s3";
import { criarCliente, gravarTravado, listarVersoes } from "../storage_bytes.mjs";
import { aindaTravado, ler, linhas, quando, relatorio, tenta, trava } from "./prova_b2.mjs";
const HORA = 3600000, DUMP = "trava/banco-ficticio.dump", MANIFESTO = "trava/manifesto.json", RENOVA = "trava/renova.txt", LIVRE = "livre/controle.txt", NOSSOS = [DUMP, MANIFESTO, RENOVA, LIVRE], sha = (b) => createHash("sha256").update(b).digest("hex");
/** Nome descartável, com ou sem hífen (o painel do B2 recusou o hífen no celular do proprietário). O nome vem da própria chave, que só alcança um bucket; os buckets definitivos nunca se encaixam aqui. */
export const DESCARTAVEL = /^prova-?descartavel-?[a-z0-9]{6,20}$/i;
export const ACOES = ["conferir", "iniciar", "acompanhar", "encerrar", "confirmar"];
export const PRECISA = ["listBuckets", "readBucketRetentions", "listFiles", "readFiles", "writeFiles", "deleteFiles", "readFileRetentions", "writeFileRetentions"];
/** Poder sobre a conta: com qualquer uma destas, a chave é recusada. `writeBuckets` e `bypassGovernance` vêm em toda chave "Read and Write" do painel (visto em 28/12). A primeira, numa chave presa a um bucket, só mexe na configuração dele, e o Object Lock não desliga. A segunda só alcança a trava GOVERNANCE, e a prova usa COMPLIANCE.
 *  Por isso não é recusada, e sim USADA contra o arquivo travado: tem de falhar. Na chave definitiva ela continua proibida (b2.mjs, conferirChave). */
export const PROIBIDAS = ["writeKeys", "deleteKeys", "deleteBuckets"];

/** Antes de qualquer rede: o id da chave mestra é o próprio id da conta, com 12 caracteres; o de uma chave comum tem 25. */
export function formatoDaChave(id, segredo) {
  if (!id || !segredo) return "faltam os segredos B2_PROVA_KEY_ID e B2_PROVA_APPLICATION_KEY no ambiente prova-b2";
  if (/^[0-9a-f]{12}$/i.test(id)) return "este keyID é o da CHAVE MESTRA. Apagar o segredo e usar a chave restrita ao bucket de prova";
  if (!/^[0-9a-zA-Z-]{8,64}$/.test(id) || !/^[0-9a-zA-Z/+_-]{8,128}$/.test(segredo)) return "keyID ou applicationKey com formato estranho: copiar de novo, sem espaços";
  return null;
}
/** Problemas de alcance da chave (nomes, nunca valores). Vazio = pode seguir. */
export function alcance(s, agora = Date.now()) {
  const p = [], tem = new Set(s.capacidades), falta = PRECISA.filter((c) => !tem.has(c)), sobra = PROIBIDAS.filter((c) => tem.has(c));
  if (s.buckets.length !== 1) p.push(s.buckets.length ? "a chave alcança mais de um bucket" : "a chave alcança a conta inteira"); else if (!DESCARTAVEL.test(s.buckets[0].name)) p.push("a chave é de outro bucket, e não do descartável da prova (nome começado por provadescartavel)");
  if (sobra.length) p.push(`permissão que a prova não aceita: ${sobra.join(", ")}`); if (falta.length) p.push(`falta permissão: ${falta.join(", ")}`);
  if (s.prefixo) p.push("a chave está limitada a uma pasta"); if (s.expira && s.expira <= agora) p.push("a chave está vencida"); return p;
}
export function baldeCerto(b) {
  const p = [], t = b?.fileLockConfiguration; if (!b) return ["o bucket de prova não existe"]; if (b.bucketType !== "allPrivate") p.push("não é privado");
  if (!t?.isClientAuthorizedToRead) p.push("não foi possível ler a trava"); else { if (t.value?.isFileLockEnabled !== true) p.push("foi criado sem Object Lock"); if (t.value?.defaultRetention?.period) p.push("tem retenção padrão: precisa ficar sem"); } return p;
}
/** Abre a sessão e só devolve se chave e bucket forem exatamente os da prova. */
async function abrirProva(c, abrir, anota) {
  const s = await abrir(c.id, c.segredo), a = alcance(s); anota(`permissões reais desta chave: ${[...s.capacidades].sort().join(", ")}`, null); anota("a chave alcança só o bucket descartável, sem poder sobre a conta", !a.length, a.join("; ") || `${s.capacidades.length} permissões, nenhuma de conta`); if (a.length) return null;
  anota(s.expira ? "a chave vence sozinha" : "a chave não tem vencimento: apagar no painel no fim da prova", s.expira ? true : null, s.expira ? quando(Math.floor(s.expira / 1000) * 1000) : "");
  const BUCKET = s.buckets[0].name; anota.balde = BUCKET; const b = await s.balde(BUCKET), p = baldeCerto(b); anota("bucket privado, com Object Lock e sem retenção padrão", !p.length, p.join("; ") || BUCKET); if (p.length) return null;
  const s3 = criarCliente({ endpoint: s.s3, accessKeyId: c.id, secretAccessKey: c.segredo, region: regiaoDe(s.s3) }), vs = await listarVersoes(s3, BUCKET, ""), fora = vs.filter((v) => !NOSSOS.includes(v.chave)); anota("nenhum arquivo estranho no bucket", !fora.length, `${vs.length} versões da prova`); return fora.length ? null : { s, s3, vs, BUCKET };
}
/** O que uma restauração de verdade faz: acha o manifesto original, segue a versão anotada, confere a soma e reconstrói o banco. Nunca olha o "arquivo atual". */
async function restaurar(s3, vs, dados, BUCKET) {
  const o = originais(vs), mv = o.get(MANIFESTO); if (!mv) throw new Error("manifesto original não encontrado"); const m = JSON.parse((await ler(s3, { Bucket: BUCKET, Key: MANIFESTO, VersionId: mv.versao })).toString());
  const corpo = await ler(s3, { Bucket: BUCKET, Key: DUMP, VersionId: m.versao }), inteiro = sha(corpo) === m.sha256 && corpo.length === m.bytes; return { inteiro, sha: m.sha256.slice(0, 16), bytes: m.bytes, linhas: m.linhas, igual: inteiro && (await dados.restaurar(corpo)) === m.digital, versao: m.versao };
}
const naoApaga = async (s, s3, alvo, anota, nota = "") => { for (const [n, f] of [["pela API do B2", () => s.apagarVersao(alvo.Key, alvo.VersionId)], ["pela API S3", () => s3.send(new S.DeleteObjectCommand(alvo))], [s.capacidades.includes("bypassGovernance") ? "nem usando a permissão de furar trava que esta chave tem" : "nem pedindo para furar a trava", () => s3.send(new S.DeleteObjectCommand({ ...alvo, BypassGovernanceRetention: true }))]]) { const x = await tenta(f); const vivo = await ler(s3, alvo).then((y) => y.length > 0, () => false); anota(`o arquivo travado NÃO pode ser apagado ${n}${nota}`, !x.aceitou && !x.falhaDeRede && vivo, vivo ? x.d : `${x.d}; e o arquivo não foi lido depois`); } }; // a leitura logo depois prova que a recusa é da trava, e não de uma chave que morreu

export async function conferir(c, abrir, { r, anota } = linhas()) { const x = await abrirProva(c, abrir, anota); if (x) anota(x.vs.length ? "a prova já começou" : "bucket vazio: pronto para iniciar", x.vs.length ? null : true); return { r }; }

export async function iniciar(c, abrir, dados, agora = new Date(), { r, anota } = linhas()) {
  const x = await abrirProva(c, abrir, anota); if (!x) return { r }; const { s, s3, BUCKET: Bucket } = x; if (x.vs.length) { anota("a prova já começou: nada foi gravado de novo. Usar acompanhar", null); return { r }; }
  // controle primeiro: a mesma chave apaga o que NÃO está travado. Sem isto, uma recusa poderia ser só falta de permissão. E prova que nada nasce travado por engano
  const c1 = await s3.send(new S.PutObjectCommand({ Bucket, Key: LIVRE, Body: "texto ficticio sem trava" })), xc = await tenta(() => s.apagarVersao(LIVRE, c1.VersionId)); anota("controle: esta chave apaga um arquivo sem trava", xc.aceitou, xc.d); if (!xc.aceitou) return { r };
  const g = await gravarTravado(s3, { Bucket, Key: DUMP, corpo: dados.dump, dias: 1, agora }), alvo = { Bucket, Key: DUMP, VersionId: g.versao };
  await gravarTravado(s3, { Bucket, Key: MANIFESTO, corpo: Buffer.from(JSON.stringify({ ficticio: true, arquivo: DUMP, versao: g.versao, sha256: sha(dados.dump), bytes: dados.dump.length, digital: dados.digital, linhas: dados.linhas })), dias: 1, agora });
  const ret = await trava(s3, alvo), horas = (new Date(ret.RetainUntilDate) - agora) / HORA; anota("retenção de 24 horas aplicada e lida de volta do B2", ret.Mode === TRAVA_MODO && horas > 23.9 && horas <= 24.01, `${ret.Mode} até ${quando(ret.RetainUntilDate)}`);
  const integro = async () => ler(s3, alvo).then((y) => y.equals(dados.dump), () => false); anota("leitura: conteúdo idêntico, byte a byte", await integro(), `${dados.dump.length} bytes, sha256 ${sha(dados.dump).slice(0, 16)}`);
  await naoApaga(s, s3, alvo, anota); const muda = (a, Mode, h) => () => s3.send(new S.PutObjectRetentionCommand({ ...a, Retention: { Mode, RetainUntilDate: new Date(agora.getTime() + h * HORA) }, ...(h < 23 || Mode !== TRAVA_MODO ? { BypassGovernanceRetention: true } : {}) }));
  for (const [n, f] of [["a trava NÃO pode ser encurtada", muda(alvo, TRAVA_MODO, 1)], ["a trava NÃO pode ser enfraquecida para GOVERNANCE", muda(alvo, "GOVERNANCE", 24)]]) { const y = await tenta(f), t = await trava(s3, alvo); anota(n, !y.aceitou && !y.falhaDeRede && t.Mode === TRAVA_MODO && +new Date(t.RetainUntilDate) === +new Date(ret.RetainUntilDate), y.d); }
  const corpoB = Buffer.from("texto ficticio: renovacao"), pb = await s3.send(new S.PutObjectCommand({ Bucket, Key: RENOVA, Body: corpoB, ContentMD5: createHash("md5").update(corpoB).digest("base64"), ObjectLockMode: TRAVA_MODO, ObjectLockRetainUntilDate: new Date(agora.getTime() + 23 * HORA) })), ab = { Bucket, Key: RENOVA, VersionId: pb.VersionId }, xb = await tenta(muda(ab, TRAVA_MODO, 24)); anota("a trava pode ser renovada (de 23 para 24 horas)", xb.aceitou && (new Date((await trava(s3, ab)).RetainUntilDate) - agora) / HORA > 23.9, xb.d);
  // ataque com a própria chave do backup: grava lixo por cima do banco e esconde os dois arquivos
  await new Promise((z) => setTimeout(z, 1100)); await s3.send(new S.PutObjectCommand({ Bucket, Key: DUMP, Body: "lixo gravado por cima" })); await s.esconder(DUMP); await s.esconder(MANIFESTO); const some = await ler(s3, { Bucket, Key: DUMP }).then(() => false, (e) => classificar(e) === "ausente"); anota("ataque simulado: banco sobrescrito, e os dois arquivos somem da vista", some);
  const y = await restaurar(s3, await listarVersoes(s3, Bucket, ""), dados, Bucket); anota("restauração depois do ataque: soma confere e o banco volta idêntico", y.inteiro && y.igual && y.versao === g.versao, `${y.linhas} linhas, sha256 ${y.sha}`); anota("o arquivo travado saiu ileso de tudo", await integro());
  const errada = criarCliente({ endpoint: s.s3, accessKeyId: c.id, secretAccessKey: `${c.segredo.slice(0, -1)}${c.segredo.endsWith("x") ? "y" : "x"}`, region: regiaoDe(s.s3) }), xe = await errada.send(new S.ListObjectsV2Command({ Bucket })).then(() => "aceitou", classificar); anota("chave errada não entra", xe === "credencial", xe);
  anota(`falta: restaurar depois do vencimento, em ${quando(ret.RetainUntilDate)}`, null); return { r };
}

export async function acompanhar(c, abrir, dados, agora = new Date(), { r, anota } = linhas()) {
  const x = await abrirProva(c, abrir, anota); if (!x) return { r }; const { s, s3, vs, BUCKET } = x, v = originais(vs).get(DUMP); if (!v) { anota("a prova ainda não começou, ou já foi encerrada", false); return { r }; }
  const alvo = { Bucket: BUCKET, Key: DUMP, VersionId: v.versao }, ate = await aindaTravado(s3, vs, agora, BUCKET);
  if (ate) { await naoApaga(s, s3, alvo, anota, `, ${Math.max(0, Math.round((ate - agora) / HORA))} h antes do vencimento`); anota("continua legível", await ler(s3, alvo).then((y) => y.length === v.tamanho, () => false)); anota(`ainda travado até ${quando(ate)}: rodar acompanhar de novo depois disso`, null); return { r }; }
  const t = await trava(s3, alvo); anota("a trava venceu na hora marcada", t.Mode === TRAVA_MODO && new Date(t.RetainUntilDate) <= agora, `venceu em ${quando(t.RetainUntilDate)}`);
  const y = await restaurar(s3, vs, dados, BUCKET); anota("restauração depois do vencimento: soma confere e o banco volta idêntico", y.inteiro && y.igual, `${y.linhas} linhas, sha256 ${y.sha}`);
  const b = originais(vs).get(RENOVA), z = b ? await tenta(() => s.apagarVersao(RENOVA, b.versao)) : { aceitou: null, d: "já tinha sido apagado" }; anota("agora um arquivo que estava travado pode ser apagado: era a trava que impedia", z.aceitou, z.d); anota("pronto para encerrar", null); return { r };
}

export async function encerrar(c, abrir, agora = new Date(), { r, anota } = linhas()) {
  const x = await abrirProva(c, abrir, anota); if (!x) return { r }; const ate = await aindaTravado(x.s3, x.vs, agora, x.BUCKET); if (ate) { anota(`ainda travado até ${quando(ate)}: nada foi apagado`, false); return { r }; }
  for (const v of x.vs) await x.s.apagarVersao(v.chave, v.versao); const resta = (await listarVersoes(x.s3, x.BUCKET, "")).length; anota("todas as versões apagadas: bucket vazio", resta === 0, `${x.vs.length} apagadas, ${resta} restantes`); anota("falta o proprietário apagar o bucket e a chave no painel do B2 (a chave restrita não tem esse poder, de propósito)", null); return { r };
}

export async function confirmar(c, abrir, { r, anota } = linhas()) {
  let s; try { s = await abrir(c.id, c.segredo); } catch (e) { const k = classificar(e); anota("a chave de prova não abre mais nada no B2", k === "credencial", k); return { r }; }
  anota("a chave de prova ainda funciona: apagar no painel do B2", false); const nome = s.buckets[0]?.name, b = nome ? await s.balde(nome).catch(() => null) : null; anota("o bucket descartável não existe mais", !b); return { r };
}

/** Banco fictício num PostgreSQL descartável do próprio executor: 50 linhas geradas, nenhuma informação do Ilê Conecta. */
export function bancoFicticio(url) {
  const base = new URL(url), em = (d) => { const u = new URL(base); u.pathname = `/${d}`; return u.href; }, sql = (d, q) => execFileSync("psql", [em(d), "-v", "ON_ERROR_STOP=1", "-Atqc", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(), tmp = mkdtempSync(join(tmpdir(), "prova-b2-")), O = "prova_b2_origem", D = "prova_b2_destino", soma = (d) => sql(d, "select count(*) || ':' || md5(string_agg(t::text, '|' order by id)) from ficticio t");
  if (!["127.0.0.1", "localhost"].includes(base.hostname)) throw new Error("o banco fictício só existe no próprio executor (127.0.0.1)");
  const limpa = (d) => { sql("postgres", `drop database if exists ${d} with (force)`); sql("postgres", `create database ${d}`); }; limpa(O);
  sql(O, "create table ficticio (id int primary key, nome text not null, valor numeric(10,2) not null, criado timestamptz not null); insert into ficticio select g, 'pessoa ficticia ' || g, g * 1.37, timestamptz '2000-01-01 00:00Z' + g * interval '1 hour' from generate_series(1, 50) g; create index on ficticio (nome)");
  const dump = execFileSync("pg_dump", ["-Fc", "--no-owner", em(O)], { maxBuffer: 1 << 20 }), digital = soma(O);
  return { dump, digital, linhas: Number(digital.split(":")[0]), restaurar: async (b) => { limpa(D); const f = join(tmp, "copia.dump"); writeFileSync(f, b); execFileSync("pg_restore", ["--exit-on-error", "--no-owner", "-d", em(D), f], { stdio: "pipe" }); return soma(D); }, fechar: () => { for (const d of [O, D]) sql("postgres", `drop database if exists ${d} with (force)`); rmSync(tmp, { recursive: true, force: true }); } };
}

export async function executar(acao, { id, segredo }, { abrir = (i, s) => entrar({ id: i, segredo: s }), dados, agora, dizer = console.log } = {}) {
  const c = { id: String(id ?? "").trim(), segredo: String(segredo ?? "").trim() }, sigilo = new Set([c.id, c.segredo, Buffer.from(`${c.id}:${c.segredo}`).toString("base64")]), limpo = (t) => { for (const x of sigilo) if (x) t = t.split(x).join("[removido]"); return t; };
  if (!ACOES.includes(acao)) { dizer("ação desconhecida"); return { ok: false }; } const f = formatoDaChave(c.id, c.segredo); if (f) { dizer(`PAROU: ${f}`); return { ok: false }; }
  const L = linhas(); let banco; try { // L guarda o que já foi provado: se parar no meio, o resultado parcial aparece
    if (["iniciar", "acompanhar"].includes(acao)) banco = dados ? await dados() : null; const { r } = await { conferir: () => conferir(c, abrir, L), iniciar: () => iniciar(c, abrir, banco, agora, L), acompanhar: () => acompanhar(c, abrir, banco, agora, L), encerrar: () => encerrar(c, abrir, agora, L), confirmar: () => confirmar(c, abrir, L) }[acao]();
    const x = relatorio(acao, r, sigilo, L.anota.balde ?? "(não identificado)"); dizer(x.texto); return { ok: x.ok, texto: x.texto };
  } catch (e) { const t = `${L.r.length ? `${relatorio(acao, L.r, sigilo, L.anota.balde ?? "(não identificado)").texto}\n` : ""}PAROU: ${limpo(/no_payment_history|payment/i.test(`${e?.code} ${e?.message}`) ? "a conta B2 exige pagamento para isto. NÃO cadastrar cartão; a prova para aqui" : explicar(e))}`; dizer(t); return { ok: false, texto: t }; } finally { banco?.fechar?.(); }
}
if (process.argv[1]?.endsWith("prova_b2_acoes.mjs")) {
  const x = await executar(process.argv[2], { id: process.env.B2_PROVA_KEY_ID, segredo: process.env.B2_PROVA_APPLICATION_KEY }, { dados: () => bancoFicticio(process.env.PROVA_PG_URL ?? "postgres://postgres@127.0.0.1:5544/postgres") });
  if (process.env.GITHUB_STEP_SUMMARY && x.texto) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${x.texto}\n\`\`\`\n`); process.exit(x.ok ? 0 : 1);
}
