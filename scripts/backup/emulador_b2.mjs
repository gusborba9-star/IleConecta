// EMULADOR do Backblaze B2 para testes: só 127.0.0.1, em memória, sem dependências. Não é usado por nenhum workflow com segredo.
// Reproduz o que a documentação oficial descreve e o emulador S3 comum não tem: versões e marcadores, trava por versão, permissões por chave, limite diário, regras do bucket e a API nativa.
// Onde a documentação não é clara, erra para o lado mais rígido (ex.: apagar pelo nome na API S3 exige writeFiles E deleteFiles). A assinatura AWS V4 é conferida de verdade.
// Uso: node emulador_b2.mjs <porta>   |   import { emulador }   |   controle dos testes: POST /__ctl
import { createServer } from "node:http";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { CHAVES, ARQUIVOS, CONJUNTO } from "./b2.mjs";
const DIA = 86400000, sha = (b) => createHash("sha256").update(b).digest("hex"), hmac = (k, d) => createHmac("sha256", k).update(d).digest(), md5 = (b, e = "hex") => createHash("md5").update(b).digest(e);
const xml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const trava = { isFileLockEnabled: true, defaultRetention: { mode: null, period: null } };
/** Conta de teste com os dois buckets e as quatro chaves de privilégio mínimo. `pre` = prefixos usados no bucket do backup. */
export const configPadrao = ({ copia = "bkp", evidencias = "evid", pre = [""] } = {}) => ({
  buckets: {
    [copia]: { bucketType: "allPrivate", trava, lifecycleRules: pre.flatMap((p) => [...CONJUNTO, ...ARQUIVOS].map((x) => ({ fileNamePrefix: p + x, daysFromHidingToDeleting: 7, daysFromUploadingToHiding: null }))) },
    [evidencias]: { bucketType: "allPrivate", trava: { isFileLockEnabled: false }, lifecycleRules: [{ fileNamePrefix: "estado/", daysFromHidingToDeleting: 7, daysFromUploadingToHiding: null }] },
  },
  chaves: Object.fromEntries([["copia", copia], ["leitura", copia], ["evidencia", evidencias], ["evidencia_leitura", evidencias]].map(([k, b]) => [`id-${k}`, { segredo: `segredo-${k}`, caps: [...CHAVES[k]], buckets: [b] }])),
});
export async function emulador(porta = 0, config = configPadrao()) {
  const est = { desvio: 0, limite: false, falhas: [], pedidos: [], buckets: {}, chaves: structuredClone(config.chaves), passes: new Map(), relogio: 0 };
  for (const [n, b] of Object.entries(config.buckets)) est.buckets[n] = { nome: n, id: `b-${n}`, ...structuredClone(b), v: new Map() };
  const agora = () => Date.now() + est.desvio, erro = (status, code, message = code) => Object.assign(new Error(message), { status, code });
  const travada = (v) => v.modo && v.ate > agora(), novaVersao = (b, k, v) => { est.relogio = Math.max(est.relogio + 1, agora()); const x = { id: `4_z${randomBytes(12).toString("hex")}`, quando: est.relogio, ...v }; b.v.set(k, [...(b.v.get(k) ?? []), x]); return x; };
  const pode = (ch, b, k, ...caps) => { if (est.limite) throw erro(403, "AccessDenied", "Transaction cap exceeded, see the Caps & Alerts page to increase your cap."); if (!caps.every((c) => ch.caps.includes(c)) || (ch.buckets.length && !ch.buckets.includes(b)) || (ch.prefixo && !k.startsWith(ch.prefixo))) throw erro(403, "AccessDenied", "not entitled"); if (!est.buckets[b]) throw erro(404, "NoSuchBucket"); return est.buckets[b]; };
  function assinatura(req, u, corpo) {
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/.exec(req.headers.authorization ?? ""); if (!m) throw erro(401, "Unauthorized", "missing credentials");
    const [, id, dia, reg, hs, ass] = m, ch = est.chaves[id]; if (!ch || (ch.expira && ch.expira < agora())) throw erro(401, "InvalidAccessKeyId", "Malformed Access Key Id");
    const h = req.headers["x-amz-content-sha256"]; if (h !== "UNSIGNED-PAYLOAD" && h !== sha(corpo)) throw erro(400, "XAmzContentSHA256Mismatch");
    for (const n of Object.keys(req.headers)) if (n.startsWith("x-amz-") && !hs.split(";").includes(n)) throw erro(403, "AccessDenied", "header not signed");
    const [caminho, q = ""] = req.url.split("?"), qs = q.split("&").filter(Boolean).map((p) => (p.includes("=") ? p : `${p}=`)).sort().join("&");
    const can = [req.method, caminho, qs, ...hs.split(";").map((n) => `${n}:${String(req.headers[n] ?? "").trim().replace(/ +/g, " ")}`), "", hs, h].join("\n"), data = req.headers["x-amz-date"];
    const k = hmac(hmac(hmac(hmac(`AWS4${ch.segredo}`, dia), reg), "s3"), "aws4_request"), esp = createHmac("sha256", k).update(["AWS4-HMAC-SHA256", data, `${dia}/${reg}/s3/aws4_request`, sha(can)].join("\n")).digest("hex");
    if (esp !== ass) throw erro(403, "SignatureDoesNotMatch"); return ch;
  }
  const cab = (v) => ({ ETag: `"${v.etag}"`, "x-amz-version-id": v.id, "Content-Length": v.corpo.length, "Last-Modified": new Date(v.quando).toUTCString(), ...(v.tipo ? { "Content-Type": v.tipo } : {}), ...(v.cache ? { "Cache-Control": v.cache } : {}) });
  function s3(req, u, corpo) {
    const ch = assinatura(req, u, corpo), [bn, ...r] = decodeURIComponent(u.pathname).slice(1).split("/"), k = r.join("/"), q = u.searchParams, H = req.headers, M = req.method;
    const op = !k ? (q.has("versions") ? "ListObjectVersions" : "ListObjectsV2") : q.has("retention") ? `${M === "PUT" ? "Put" : "Get"}ObjectRetention` : { GET: "GetObject", HEAD: "HeadObject", PUT: "PutObject", DELETE: "DeleteObject" }[M];
    est.pedidos.push({ op, bucket: bn, chave: k, versao: q.get("versionId"), chaveId: Object.keys(est.chaves).find((i) => est.chaves[i] === ch) });
    const f = est.falhas.find((x) => x.op === op && k.includes(x.chave ?? "") && x.vezes !== 0); if (f) { if (f.vezes) f.vezes--; if (f.depois && op === "PutObject") { novaVersao(est.buckets[bn], k, { corpo, etag: md5(corpo), tipo: H["content-type"], ...lerTrava(H) }); } throw erro(f.status, f.codigo ?? "ServiceUnavailable", f.mensagem ?? "falha-simulada"); }
    if (!k) {
      const b = pode(ch, bn, q.get("prefix") ?? "", "listFiles"), pre = q.get("prefix") ?? "", max = Math.min(Number(q.get("max-keys") ?? 1000), est.pagina ?? 1000), ks = [...b.v.keys()].filter((x) => x.startsWith(pre)).sort();
      if (op === "ListObjectVersions") {
        const l = ks.flatMap((x) => [...b.v.get(x)].reverse().map((v, i) => ({ x, v, atual: i === 0 }))), km = q.get("key-marker"), vm = q.get("version-id-marker"), i0 = km ? l.findIndex((y) => y.x === km && y.v.id === vm) + 1 : 0, p = l.slice(i0, i0 + max), mais = i0 + max < l.length;
        return { xml: `<ListVersionsResult><IsTruncated>${mais}</IsTruncated>${mais ? `<NextKeyMarker>${xml(p.at(-1).x)}</NextKeyMarker><NextVersionIdMarker>${p.at(-1).v.id}</NextVersionIdMarker>` : ""}${p.map(({ x, v, atual }) => (v.marcador ? `<DeleteMarker><Key>${xml(x)}</Key><VersionId>${v.id}</VersionId><IsLatest>${atual}</IsLatest><LastModified>${new Date(v.quando).toISOString()}</LastModified></DeleteMarker>` : `<Version><Key>${xml(x)}</Key><VersionId>${v.id}</VersionId><IsLatest>${atual}</IsLatest><LastModified>${new Date(v.quando).toISOString()}</LastModified><ETag>&quot;${v.etag}&quot;</ETag><Size>${v.corpo.length}</Size></Version>`)).join("")}</ListVersionsResult>` };
      }
      const l = ks.map((x) => [x, b.v.get(x).at(-1)]).filter(([, v]) => !v.marcador), i0 = Number(q.get("continuation-token") ?? 0), p = l.slice(i0, i0 + max), mais = i0 + max < l.length;
      return { xml: `<ListBucketResult><KeyCount>${p.length}</KeyCount><IsTruncated>${mais}</IsTruncated>${mais ? `<NextContinuationToken>${i0 + max}</NextContinuationToken>` : ""}${p.map(([x, v]) => `<Contents><Key>${xml(x)}</Key><Size>${v.corpo.length}</Size><ETag>&quot;${v.etag}&quot;</ETag><LastModified>${new Date(v.quando).toISOString()}</LastModified></Contents>`).join("")}</ListBucketResult>` };
    }
    function lerTrava(h) { const modo = h["x-amz-object-lock-mode"], ate = Date.parse(h["x-amz-object-lock-retain-until-date"]); return modo ? { modo, ate } : {}; }
    const achar = (b) => { const l = b.v.get(k) ?? [], id = q.get("versionId"), v = id ? l.find((x) => x.id === id) : l.at(-1); if (!v) throw erro(404, id ? "NoSuchVersion" : "NoSuchKey"); if (v.marcador) throw erro(id ? 405 : 404, id ? "MethodNotAllowed" : "NoSuchKey"); return v; };
    if (op === "GetObject" || op === "HeadObject") { const v = achar(pode(ch, bn, k, "readFiles")); return { cab: cab(v), corpo: op === "GetObject" ? v.corpo : null }; }
    if (op === "PutObject") {
      const t = lerTrava(H), b = pode(ch, bn, k, "writeFiles", ...(t.modo ? ["writeFileRetentions"] : []));
      if (t.modo) { if (!b.trava?.isFileLockEnabled) throw erro(400, "InvalidRequest", "Bucket is missing Object Lock Configuration"); if (!H["content-md5"]) throw erro(400, "InvalidRequest", "Content-MD5 is required with Object Lock"); if (!(t.ate > agora()) || t.ate > agora() + 3000 * DIA) throw erro(400, "InvalidArgument"); }
      if (H["content-md5"] && H["content-md5"] !== md5(corpo, "base64")) throw erro(400, "BadDigest");
      if (est.ignorarTrava) delete t.modo; if (est.rebaixarTrava && t.modo) t.modo = "GOVERNANCE"; if (est.encurtarTrava && t.modo) t.ate -= DIA; const v = novaVersao(b, k, { corpo, etag: md5(corpo), tipo: H["content-type"], cache: H["cache-control"], ...t }); return { cab: { ETag: `"${v.etag}"`, "x-amz-version-id": v.id } };
    }
    if (op === "GetObjectRetention") { const v = achar(pode(ch, bn, k, "readFileRetentions")); if (!v.modo) throw erro(404, "NoSuchObjectLockConfiguration"); return { xml: `<Retention><Mode>${v.modo}</Mode><RetainUntilDate>${new Date(v.ate).toISOString()}</RetainUntilDate></Retention>` }; }
    if (op === "PutObjectRetention") {
      const v = achar(pode(ch, bn, k, "writeFileRetentions")), t = corpo.toString(), modo = /<Mode>(\w+)</.exec(t)?.[1], ate = Date.parse(/<RetainUntilDate>([^<]+)</.exec(t)?.[1]);
      if (travada(v) && (ate < v.ate || modo !== v.modo) && !(v.modo === "GOVERNANCE" && ch.caps.includes("bypassGovernance") && H["x-amz-bypass-governance-retention"] === "true")) throw erro(403, "AccessDenied", "locked"); v.modo = modo; v.ate = ate; return {};
    }
    if (op === "DeleteObject") {
      const id = q.get("versionId"); if (!id) { const v = novaVersao(pode(ch, bn, k, "writeFiles", "deleteFiles"), k, { marcador: true }); return { status: 204, cab: { "x-amz-delete-marker": "true", "x-amz-version-id": v.id } }; }
      const b = pode(ch, bn, k, "deleteFiles"), l = b.v.get(k) ?? [], v = l.find((x) => x.id === id); if (v && travada(v) && !(v.modo === "GOVERNANCE" && ch.caps.includes("bypassGovernance") && H["x-amz-bypass-governance-retention"] === "true")) throw erro(403, "AccessDenied", "file is locked");
      const r = l.filter((x) => x.id !== id); if (r.length) b.v.set(k, r); else b.v.delete(k); return { status: 204 };
    }
    throw erro(501, "NotImplemented");
  }
  function nativa(req, u, corpo) {
    const op = u.pathname.split("/").at(-1), base = `http://127.0.0.1:${srv.address().port}`; est.pedidos.push({ op });
    const f = est.falhas.find((x) => x.op === op && x.vezes !== 0); if (f) { if (f.vezes) f.vezes--; throw erro(f.status, f.codigo ?? "service_unavailable", f.mensagem ?? "falha-simulada"); }
    if (est.limite) throw erro(403, "transaction_cap_exceeded", "Transaction cap exceeded");
    if (op === "b2_authorize_account") {
      const [id, s] = Buffer.from(String(req.headers.authorization).replace(/^Basic /, ""), "base64").toString().split(":"), ch = est.chaves[id]; if (!ch || ch.segredo !== s || (ch.expira && ch.expira < agora())) throw erro(401, "unauthorized");
      const passe = randomBytes(9).toString("hex"); est.passes.set(passe, ch);
      return { json: { accountId: "conta", authorizationToken: passe, applicationKeyExpirationTimestamp: ch.expira ?? null, apiInfo: { storageApi: { apiUrl: est.apiFalsa ?? base, s3ApiUrl: est.s3Falso ?? base, allowed: { capabilities: ch.caps, namePrefix: ch.prefixo ?? null, buckets: ch.buckets.map((n) => ({ id: `b-${n}`, name: n })) } } } } };
    }
    const ch = est.passes.get(req.headers.authorization); if (!ch) throw erro(401, "bad_auth_token"); const c = JSON.parse(corpo.toString() || "{}"), nb = (n) => { if (ch.buckets.length && !ch.buckets.includes(n)) throw erro(401, "unauthorized"); return est.buckets[n]; };
    if (op === "b2_list_buckets") { if (!ch.caps.includes("listBuckets")) throw erro(401, "unauthorized"); const b = nb(c.bucketName); return { json: { buckets: b ? [{ bucketName: b.nome, revision: b.revision ?? 1, bucketId: b.id, bucketType: b.bucketType, lifecycleRules: b.lifecycleRules, fileLockConfiguration: ch.caps.includes("readBucketRetentions") ? { isClientAuthorizedToRead: true, value: b.trava } : { isClientAuthorizedToRead: false, value: null } }] : [] } }; }
    const cap = (...cs) => { if (!cs.every((x) => ch.caps.includes(x))) throw erro(401, "unauthorized"); };
    if (op === "b2_create_bucket") { cap("writeBuckets", ...(c.fileLockEnabled ? ["writeBucketRetentions"] : [])); if (est.buckets[c.bucketName] || est.nomesDeOutros?.includes(c.bucketName)) throw erro(400, "duplicate_bucket_name", "Bucket name is already in use."); est.buckets[c.bucketName] = { nome: c.bucketName, id: `b-${c.bucketName}`, bucketType: c.bucketType, trava: { isFileLockEnabled: !!c.fileLockEnabled, defaultRetention: { mode: null, period: null } }, lifecycleRules: c.lifecycleRules ?? [], v: new Map() }; return { json: { bucketId: `b-${c.bucketName}`, bucketName: c.bucketName } }; }
    if (op === "b2_update_bucket") { cap("writeBuckets"); const b = Object.values(est.buckets).find((x) => x.id === c.bucketId); if (!b) throw erro(400, "bad_bucket_id"); nb(b.nome); if (c.ifRevisionIs !== undefined && c.ifRevisionIs !== (b.revision ?? 1)) throw erro(409, "conflict"); if (c.lifecycleRules) b.lifecycleRules = est.ignorarRegras ? b.lifecycleRules : c.lifecycleRules; if (c.fileLockEnabled === false && b.trava?.isFileLockEnabled) throw erro(400, "bad_request", "file lock cannot be disabled"); b.revision = (b.revision ?? 1) + 1; return { json: { bucketName: b.nome, revision: b.revision } }; }
    if (op === "b2_create_key") { cap("writeKeys"); if (!/^[A-Za-z0-9-]{1,100}$/.test(c.keyName)) throw erro(400, "bad_request", "keyName"); const id = `005${randomBytes(11).toString("hex")}`, segredo = `K005${randomBytes(14).toString("hex")}`; est.chaves[id] = { segredo, caps: est.capsAMais ? [...c.capabilities, est.capsAMais] : c.capabilities, buckets: (c.bucketIds ?? []).map((x) => x.slice(2)), ...(c.validDurationInSeconds ? { expira: agora() + c.validDurationInSeconds * 1000 } : {}) }; return { json: { applicationKeyId: id, applicationKey: segredo, keyName: c.keyName } }; }
    if (op === "b2_delete_key") { cap("deleteKeys"); if (!est.chaves[c.applicationKeyId]) throw erro(400, "bad_request"); delete est.chaves[c.applicationKeyId]; return { json: {} }; }
    if (op === "b2_delete_bucket") { cap("deleteBuckets"); const n = String(c.bucketId).slice(2); if (!est.buckets[n]) throw erro(400, "bad_bucket_id"); if ([...est.buckets[n].v.values()].some((l) => l.length)) throw erro(400, "cannot_delete_non_empty_bucket"); delete est.buckets[n]; return { json: {} }; }
    if (op === "b2_delete_file_version") { cap("deleteFiles"); for (const b of Object.values(est.buckets)) { const l = b.v.get(c.fileName) ?? [], v = l.find((x) => x.id === c.fileId); if (!v) continue; if (travada(v) && !est.travaFraca) throw erro(401, "access_denied", "file is locked"); b.v.set(c.fileName, l.filter((x) => x !== v)); return { json: {} }; } throw erro(400, "file_not_present"); }
    if (op === "b2_hide_file") { if (!ch.caps.includes("writeFiles")) throw erro(401, "unauthorized"); const b = nb(String(c.bucketId).slice(2)), l = b.v.get(c.fileName); if (!l || l.at(-1).marcador) throw erro(404, "not_found"); novaVersao(b, c.fileName, { marcador: true }); return { json: { action: "hide", fileName: c.fileName } }; }
    throw erro(400, "bad_request");
  }
  /** Regras do bucket, como o B2 as roda uma vez por dia: apaga versão escondida há N dias, menos a travada. */
  function ciclo() { for (const b of Object.values(est.buckets)) for (const [k, l0] of [...b.v]) { const ds = b.lifecycleRules.filter((r) => k.startsWith(r.fileNamePrefix) && r.daysFromHidingToDeleting != null).map((r) => r.daysFromHidingToDeleting); if (!ds.length) continue; const n = Math.min(...ds) * DIA; let l = l0.filter((v, i) => v.marcador || i === l0.length - 1 || travada(v) || agora() - l0[i + 1].quando < n); if (l.every((v) => v.marcador)) l = []; if (l.length) b.v.set(k, l); else b.v.delete(k); } }
  const api = {
    est, ciclo, agora, versoes: (b, pre = "") => [...est.buckets[b].v].filter(([k]) => k.startsWith(pre)).flatMap(([k, l]) => l.map((v) => ({ k, id: v.id, marcador: !!v.marcador, tamanho: v.corpo?.length, modo: v.modo, ate: v.ate }))),
    visiveis: (b, pre = "") => [...est.buckets[b].v].filter(([k, l]) => k.startsWith(pre) && !l.at(-1).marcador).map(([k]) => k).sort(), corpo: (b, k, i = -1) => est.buckets[b].v.get(k)?.filter((v) => !v.marcador).at(i)?.corpo,
  };
  const srv = createServer((req, res) => { const ps = []; req.on("data", (d) => ps.push(d)); req.on("end", () => {
    const corpo = Buffer.concat(ps), u = new URL(req.url, "http://x"), nat = u.pathname.startsWith("/b2api/");
    try {
      if (u.pathname === "/__ctl") { const c = JSON.parse(corpo.toString()); if (c.falhas) est.falhas = c.falhas; if ("limite" in c) est.limite = c.limite; if (c.avancar) est.desvio += c.avancar; if (c.ciclo) ciclo(); res.end(JSON.stringify(c.visiveis ? api.visiveis(...c.visiveis) : c.versoes ? api.versoes(...c.versoes) : {})); return; }
      const r = nat ? nativa(req, u, corpo) : s3(req, u, corpo);
      res.writeHead(r.status ?? 200, { ...(r.xml ? { "Content-Type": "application/xml" } : r.json ? { "Content-Type": "application/json" } : {}), ...r.cab }); res.end(req.method === "HEAD" ? undefined : r.json ? JSON.stringify(r.json) : r.xml ? `<?xml version="1.0"?>${r.xml}` : r.corpo ?? undefined);
    } catch (e) { const s = e.status ?? 500; res.writeHead(s, { "Content-Type": nat ? "application/json" : "application/xml" }); res.end(req.method === "HEAD" ? undefined : nat ? JSON.stringify({ status: s, code: e.code, message: e.message }) : `<?xml version="1.0"?><Error><Code>${xml(e.code ?? "InternalError")}</Code><Message>${xml(e.message)}</Message></Error>`); }
  }); });
  await new Promise((r, j) => { srv.on("error", j); srv.listen(porta, "127.0.0.1", r); });
  return Object.assign(api, { url: `http://127.0.0.1:${srv.address().port}`, fechar: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) });
}
if (process.argv[1]?.endsWith("emulador_b2.mjs")) { const e = await emulador(Number(process.argv[2] ?? 17802), configPadrao({ pre: ["", "ile/", "falhas/"] })); console.log(`PRONTO ${e.url}`); }
