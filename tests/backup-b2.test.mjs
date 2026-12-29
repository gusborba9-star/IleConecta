// Regras do destino Backblaze B2, sem rede e sem biblioteca: endereço, permissões, bucket, trava, adulteração, erros, sessão e a vigia assinando de verdade contra o emulador.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as b2 from "../scripts/backup/b2.mjs";
import { emulador, configPadrao } from "../scripts/backup/emulador_b2.mjs";
import { balde } from "../infra/vigia/b2.js";
import { rodar, decidir, INTERVALO_H } from "../infra/vigia/vigia.js";
import { relatorioFinal, seloConfere } from "../scripts/backup/nuvem/evidencia_regras.mjs";
import { conferirSelo, nomeDaParte, nomeDosArquivos } from "../scripts/backup/conjunto.mjs";
const DIA = 86400000, T = new Date("2026-12-26T12:00:00Z");

test("endereço: só o S3 do próprio B2; a região sai dele; imitações são recusadas", () => {
  assert.equal(b2.regiaoDe("https://s3.eu-central-003.backblazeb2.com"), "eu-central-003");
  for (const x of ["http://s3.us-west-004.backblazeb2.com", "https://s3.us-west-004.backblazeb2.com/", "https://s3.us-west-004.backblazeb2.com.exemplo.com", "https://x.s3.us-west-004.backblazeb2.com", "https://s3.us-west-004.backblazeb2.com@exemplo.com", "http://127.0.0.1.exemplo.com:80", "http://localhost:1", "", null]) assert.throws(() => b2.regiaoDe(x), /inválido/, String(x));
});
test("nenhum papel consegue apagar versão, tirar trava nem mexer no bucket", () => {
  for (const [p, c] of Object.entries(b2.CHAVES)) for (const x of ["deleteFiles", "bypassGovernance", "writeBuckets", "writeBucketRetentions", "deleteBuckets", "writeKeys", "shareFiles"]) assert.ok(!c.includes(x), `${p}/${x}`);
  assert.ok(!b2.CHAVES.leitura.some((x) => /^write/.test(x)) && !b2.CHAVES.evidencia_leitura.some((x) => /^write/.test(x)));
});
test("bucket: qualquer proteção a menos reprova com o motivo", () => {
  const bom = () => ({ bucketType: "allPrivate", lifecycleRules: [...b2.ARQUIVOS, ...b2.CONJUNTO].map((x) => ({ fileNamePrefix: x, daysFromHidingToDeleting: 7, daysFromUploadingToHiding: null })), fileLockConfiguration: { isClientAuthorizedToRead: true, value: { isFileLockEnabled: true, defaultRetention: { mode: null, period: null } } } });
  assert.deepEqual(b2.conferirBalde("copia", bom()), []);
  const mau = (f, re) => { const b = bom(); f(b); assert.match(b2.conferirBalde("copia", b).join("; "), re); };
  mau((b) => { b.bucketType = "allPublic"; }, /não é privado/); mau((b) => { b.fileLockConfiguration.value.isFileLockEnabled = false; }, /sem a trava/); mau((b) => { b.fileLockConfiguration = { isClientAuthorizedToRead: false, value: null }; }, /não foi possível ler/);
  mau((b) => { b.lifecycleRules[0].daysFromUploadingToHiding = 30; }, /última cópia sumiria/); mau((b) => { b.lifecycleRules.push({ fileNamePrefix: "", daysFromHidingToDeleting: 1, daysFromUploadingToHiding: null }); }, /storage\/ apaga antes de 7 dias/); mau((b) => { b.lifecycleRules = b.lifecycleRules.filter((r) => r.fileNamePrefix !== "storage/"); }, /falta a regra .* storage\//);
  mau((b) => { b.lifecycleRules.pop(); }, /falta a regra .* manifest\//); mau((b) => { b.lifecycleRules[1].daysFromHidingToDeleting = 1; }, /antes de 7 dias/); mau((b) => { b.fileLockConfiguration.value.defaultRetention = { mode: "compliance", period: { duration: 1, unit: "years" } }; }, /acima de 30 dias/);
  assert.deepEqual(b2.conferirBalde("copia", null), ["não encontrado"]);
});
test("trava: prazo certo por pasta, com teto que nem um engano de código ultrapassa", () => {
  assert.equal(b2.diasDeTrava("db/x"), 2); assert.equal(b2.diasDeTrava("manifest/x", true), 30); assert.equal(b2.diasDeTrava("storage/x"), 30); assert.throws(() => b2.diasDeTrava("outra/x")); assert.throws(() => b2.diasDeTrava("dbx"));
  assert.equal(b2.travaAte(new Date("2026-12-26T12:00:00.999Z"), 2).toISOString(), "2026-12-28T12:00:00.000Z"); for (const d of [0, 31, 3000, 1.5, NaN, undefined]) assert.throws(() => b2.travaAte(T, d));
  assert.equal(b2.precisaRenovar(new Date(T.getTime() + 25 * DIA).toISOString(), T), false); assert.equal(b2.precisaRenovar(new Date(T.getTime() + 19 * DIA).toISOString(), T), true); assert.equal(b2.precisaRenovar(undefined, T), true, "sem data anotada, renova");
});
test("erros: 403 de limite diário não se confunde com falta de permissão", () => {
  const c = (s, name, message = "") => b2.classificar({ name, message, $metadata: { httpStatusCode: s } });
  assert.equal(c(403, "AccessDenied", "Transaction cap exceeded"), "limite"); assert.equal(b2.classificar({ status: 403, code: "transaction_cap_exceeded" }), "limite"); assert.equal(c(403, "AccessDenied", "not entitled"), "permissao"); assert.equal(c(401, "x"), "credencial"); assert.equal(c(403, "SignatureDoesNotMatch"), "credencial"); assert.equal(c(503, "x"), "ocupado"); assert.equal(c(500, "x"), "indisponivel"); assert.equal(c(404, "x"), "ausente"); assert.equal(b2.classificar(new Error("qualquer")), "outro");
});
test("sessão: insiste em 429/503, não insiste em chave errada, e o passe nunca vai para endereço estranho", async () => {
  const e = await emulador(), k = { endpoint: e.url, id: "id-copia", segredo: "segredo-copia" }, n = () => e.est.pedidos.length;
  try {
    e.est.falhas = [{ op: "b2_authorize_account", status: 503, vezes: 2 }]; assert.ok((await b2.entrar(k, { base: 1 })).capacidades.includes("writeFiles")); assert.equal(n(), 3);
    e.est.falhas = [{ op: "b2_authorize_account", status: 429 }]; await assert.rejects(b2.entrar(k, { base: 1, tentativas: 3 })); assert.equal(n(), 6); e.est.falhas = [];
    await assert.rejects(b2.entrar({ ...k, segredo: "errado" }, { base: 1 }), (x) => b2.classificar(x) === "credencial" && !String(x).includes("errado")); assert.equal(n(), 7);
    e.est.apiFalsa = "https://api.exemplo.com"; await assert.rejects(b2.entrar(k), /endereço desconhecido/);
    const f = (apiUrl) => async () => new Response(JSON.stringify({ accountId: "a", authorizationToken: "t", apiInfo: { storageApi: { apiUrl, allowed: { capabilities: [], buckets: [] } } } })), P = { endpoint: "https://s3.us-west-004.backblazeb2.com", id: "a", segredo: "b" };
    await b2.entrar(P, { fetch: f("https://api004.backblazeb2.com") }); for (const u of ["https://api.backblazeb2.com.exemplo.com", "http://api004.backblazeb2.com", "https://exemplo.com/api.backblazeb2.com"]) await assert.rejects(b2.entrar(P, { fetch: f(u) }), /endereço desconhecido/);
  } finally { await e.fechar(); }
});
test("adulteração: reenvio automático é inofensivo; conteúdo por cima e sumiço são acusados; a limpeza normal não", () => {
  const v = (chave, etag, o = {}) => ({ chave, etag, marcador: false, quando: 1, ...o }), m = (chave) => ({ chave, marcador: true, quando: 9 }), nao = () => false;
  assert.deepEqual(b2.adulteracoes([v("a", "1"), v("a", "1")], nao), { sobrepostas: [], escondidas: [] }); assert.deepEqual(b2.adulteracoes([v("a", "1"), v("a", "2")], nao).sobrepostas, ["a"]); assert.deepEqual(b2.adulteracoes([v("a", "1"), m("a")], nao).escondidas, ["a"]);
  assert.deepEqual(b2.adulteracoes([v("a", "1"), m("a")], () => true).escondidas, []); assert.deepEqual(b2.adulteracoes([m("a")], nao).escondidas, [], "sobrou só o marcador depois da regra do bucket"); assert.equal(b2.originais([v("a", "2", { quando: 5 }), v("a", "1", { quando: 2 })]).get("a").etag, "1", "vale a primeira"); assert.equal(b2.originais([v("a", "2"), v("a", "1")]).get("a").etag, "1", "mesmo horário: a API lista a mais nova antes");
});
test("selo do B2 sem a versão de um pedaço é recusado", () => {
  const e = "2026-12-26/120000-0123456789abcdef", h = "a".repeat(64), s = () => ({ versao: 2, execucao: e, travado: true, partes: Object.fromEntries(["db", "schema", "complementos"].map((p) => [p, { nome: nomeDaParte(p, e), cifrado_sha256: h, versao_id: "4_zabcdef0123" }])), dump_sha256: h, schema_sha256: h, complementos_sha256: h, arquivos: { nome: nomeDosArquivos(e), sha256: h, versao_id: "4_zabcdef0123" } });
  conferirSelo(s(), e); const a = s(); delete a.partes.db.versao_id; assert.throws(() => conferirSelo(a, e), /versão de um pedaço/); const b = s(); b.arquivos.versao_id = ""; assert.throws(() => conferirSelo(b, e), /versão de um pedaço/);
});
test("evidência: conjunto forjado com a chave do backup reprova a restauração, mesmo que tudo o mais passe", () => {
  const selo = { execucao: "e", sha256: "x" }; assert.equal(seloConfere(selo, { conjunto: "e", selo_sha256: "x" }), true); assert.equal(seloConfere(selo, { conjunto: "e", selo_sha256: "y" }), false); assert.equal(seloConfere(selo, { conjunto: "z", selo_sha256: "x" }), false); assert.equal(seloConfere(selo, null), null);
  const f = (selo_confere) => relatorioFinal({ bruto: JSON.stringify({ aprovado: true, itens: [{ criterio: "B1", nome: "n", ok: true }] }), isolamento: ["ok"], destruido: true, selo_confere }).aprovado; assert.equal(f(true), true); assert.equal(f(null), true); assert.equal(f(false), false);
});
test("vigia no B2: lê, grava e lista com assinatura válida; sem o B2 não inventa 'nenhuma cópia' nem perde a memória", async () => {
  const e = await emulador(), env = { EVIDENCIA_ENDPOINT: e.url, EVIDENCIA_ACCESS_KEY_ID: "id-evidencia", EVIDENCIA_SECRET_ACCESS_KEY: "segredo-evidencia", EVIDENCIA_BUCKET: "evid", LIGADA: "sim", REPOSITORIO: "x/y", TOKEN_GITHUB: "TKG", CHAVE_EMAIL: "TKE" }, real = globalThis.fetch, idas = [];
  globalThis.fetch = async (u, o) => (String(u).startsWith(e.url) ? real(u, o) : (idas.push([String(u), o.body]), new Response(null, { status: 204 })));
  try {
    const b = balde(env); await b.put("execucoes/2026-12-25/100000.json", '{"ação":"ok"}'); await b.put("estado/com espaço (1)'.json", "x"); assert.deepEqual(await (await b.get("execucoes/2026-12-25/100000.json")).json(), { ação: "ok" }); assert.equal(await (await b.get("estado/com espaço (1)'.json")).text(), "x"); assert.equal(await b.get("nada"), null);
    assert.deepEqual((await b.list({ prefix: "execucoes/2026-12-25/" })).objects, [{ key: "execucoes/2026-12-25/100000.json" }]); await assert.rejects(balde({ ...env, EVIDENCIA_SECRET_ACCESS_KEY: "errado" }).get("x"), /403/); await assert.rejects(balde({ ...env, EVIDENCIA_BUCKET: "bkp" }).get("x"), /403/, "não alcança o backup");
    for (const k of ["EVIDENCIA_ENDPOINT", "EVIDENCIA_BUCKET"]) assert.throws(() => balde({ ...env, [k]: "" })); assert.throws(() => balde({ ...env, EVIDENCIA_ENDPOINT: "https://exemplo.com" }));
    const t = Date.parse("2026-12-26T12:07:00Z"); await b.put("estado/ultimo.json", JSON.stringify({ quando: new Date(t - 50 * 60000).toISOString(), completa: true, alertas: 2 })); await rodar(env, t); assert.ok(idas.some(([u]) => u.includes("dispatches")) && idas.some(([, x]) => /mexeu no destino/.test(x))); const mem = e.corpo("evid", "estado/vigia.json").toString();
    idas.length = 0; e.est.falhas = [{ op: "GetObject", status: 500 }]; const r = await rodar(env, t + INTERVALO_H * 3600000); assert.equal(r.cega, true); assert.equal(idas.length, 1, "aciona a cópia, sem enxurrada de e-mail"); assert.equal(e.corpo("evid", "estado/vigia.json").toString(), mem, "memória intacta");
    idas.length = 0; await rodar(env, Date.parse("2026-12-26T18:07:00Z")); assert.ok(idas.some(([, x]) => /não conseguiu ler/.test(x))); assert.ok(!idas.some(([, x]) => /Não existe nenhuma cópia/.test(x)));
  } finally { globalThis.fetch = real; await e.fechar(); }
  assert.deepEqual(decidir({ agora: 0, ultimo: { quando: new Date(0).toISOString(), alertas: 0 }, restauracao: { quando: new Date(0).toISOString(), aprovado: true } }).avisos, []);
});
test("o emulador nunca entra em workflow com segredo, e nada cita a Cloudflare R2 no caminho do backup", () => {
  for (const w of ["backup-horario", "restauracao-nuvem", "conferir-segredos"]) { const y = readFileSync(`.github/workflows/${w}.yml`, "utf8"); assert.doesNotMatch(y, /emulador_b2|127\.0\.0\.1|r2\.cloudflare/i, w); }
});
test("rede fora do ar não é confundida com arquivo ausente", () => { assert.equal(b2.classificar(Object.assign(new Error("fetch failed"), { code: "ENOTFOUND" })), "indisponivel"); assert.equal(b2.classificar(Object.assign(new Error("NoSuchKey"), { status: 404 })), "ausente"); });
