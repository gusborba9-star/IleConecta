// Ensaio da cópia dos BYTES do Storage com três servidores S3 emulados (origem, backup, alvo de restauração) — SigV4 real, cliente AWS real —
// e dos METADADOS (storage.objects) num PostgreSQL descartável: dump → restauração → conferência cruzada metadados × bytes.
// Pré-requisito: npm ci --prefix scripts/backup   (dependências isoladas do app)
import { createRequire } from "node:module";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { freshDb, connect } from "./pgbase.mjs";
import { criarCliente, copiar, verificar, restaurar, conferirMetadados, destinoDeRemote, cifradorAge, decifradorAge, paraLog } from "../../scripts/backup/storage_bytes.mjs";
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from "../../scripts/backup/node_modules/@aws-sdk/client-s3/dist-cjs/index.js";
const S3rver = createRequire(new URL("../../scripts/backup/package.json", import.meta.url))("s3rver");
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const base = mkdtempSync(join(tmpdir(), "s3v-"));
const sobe = (nome, porta, buckets) => new Promise((res, rej) => { const s = new S3rver({ port: porta, address: "127.0.0.1", silent: true, directory: join(base, nome), configureBuckets: buckets.map((name) => ({ name })) }); s.run((e) => (e ? rej(e) : res(s))); });
const [sOrig, sBkp, sAlvo] = [await sobe("o", 47801, ["avatars", "docs"]), await sobe("b", 47802, ["bkp"]), await sobe("a", 47803, [])];
const cred = { accessKeyId: "S3RVER", secretAccessKey: "S3RVER" };
const src = criarCliente({ endpoint: "http://127.0.0.1:47801", ...cred }), dstRaw = criarCliente({ endpoint: "http://127.0.0.1:47802", ...cred }), alvo = criarCliente({ endpoint: "http://127.0.0.1:47803", ...cred });
const comandos = []; const dst = { send: (c) => { comandos.push(c.constructor.name); return dstRaw.send(c); } };   // espião: registra tudo o que o backup manda ao destino
const sha = (b) => createHash("sha256").update(b).digest("hex");
const put = (cli, Bucket, Key, Body) => cli.send(new PutObjectCommand({ Bucket, Key, Body, ContentLength: Body.length }));
const get = async (cli, Bucket, Key) => { const r = await cli.send(new GetObjectCommand({ Bucket, Key })); const p = []; for await (const c of r.Body) p.push(c); return Buffer.concat(p); };
const OBJ = { "avatars/casa-1/logo.png": randomBytes(300_000), "avatars/a b/ação ç.jpg": randomBytes(1234), "docs/ritual/ata.pdf": randomBytes(6_000_000), "docs/vazio.txt": Buffer.alloc(0), "docs/a/b/c/d.bin": randomBytes(77) };
for (const [k, v] of Object.entries(OBJ)) { const [b, ...r] = k.split("/"); await put(src, b, r.join("/"), v); }
const dest = destinoDeRemote("DEST:bkp/ile");
ok("destinoDeRemote lê bucket e prefixo", dest.bucket === "bkp" && dest.prefixo === "ile");
const P = dest.prefixo, B = dest.bucket;
const T0 = new Date("2026-12-23T18:00:00Z");

// ---- rodada 1: cópia completa ----
const m1 = await copiar({ src, dst, destinoBucket: B, prefixo: P, agora: T0 });
ok("rodada 1 copia todos os 5 objetos (inclui arquivo vazio, caminho com espaço/acento e 6 MB), 0 falhas", m1.resumo.copiados === 5 && m1.resumo.falhas === 0 && m1.resumo.bytes === Object.values(OBJ).reduce((a, b) => a + b.length, 0), JSON.stringify(m1.resumo));
ok("bytes no backup idênticos aos da origem (sha256)", sha(await get(dstRaw, B, "ile/storage/docs/ritual/ata.pdf")) === sha(OBJ["docs/ritual/ata.pdf"]) && sha(await get(dstRaw, B, "ile/storage/avatars/a b/ação ç.jpg")) === sha(OBJ["avatars/a b/ação ç.jpg"]));
const v1 = await verificar({ src, dst, destinoBucket: B, prefixo: P, manifesto: m1.manifesto });
ok("verificação da rodada 1: 5 conferidos, nada faltando, 0 problemas", v1.conferidos === 5 && v1.problemas.length === 0 && v1.faltandoNoBackup === 0, JSON.stringify(v1));

// ---- rodada 2: incremental (nada mudou) ----
const m2 = await copiar({ src, dst, destinoBucket: B, prefixo: P, agora: new Date(T0.getTime() + 3600e3) });
ok("rodada 2 (nada mudou): 0 copiados, 5 ignorados, 0 bytes transferidos", m2.resumo.copiados === 0 && m2.resumo.ignorados === 5 && m2.resumo.bytes === 0, JSON.stringify(m2.resumo));
const m2b = await copiar({ src, dst, destinoBucket: B, prefixo: P, agora: new Date(T0.getTime() + 3600e3) });
ok("dois manifestos no mesmo instante NÃO se sobrescrevem", m2b.manifesto !== m2.manifesto && (await dstRaw.send(new ListObjectsV2Command({ Bucket: B, Prefix: "ile/storage-manifest/" }))).KeyCount >= 3);

// ---- rodada 3: objeto alterado na origem, objeto novo, objeto apagado na origem ----
const novoConteudo = randomBytes(5000); await put(src, "avatars", "casa-1/logo.png", novoConteudo);
const extra = randomBytes(999); await put(src, "docs", "novo.txt", extra);
await src.send(new DeleteObjectCommand({ Bucket: "docs", Key: "a/b/c/d.bin" }));
const m3 = await copiar({ src, dst, destinoBucket: B, prefixo: P, agora: new Date(T0.getTime() + 7200e3) });
ok("rodada 3: 1 novo, 1 versão, 3 ignorados", m3.resumo.copiados === 1 && m3.resumo.versoes === 1 && m3.resumo.ignorados === 3 && m3.resumo.falhas === 0, JSON.stringify(m3.resumo));
ok("o ORIGINAL do backup continua intacto; a versão nova fica separada, com o conteúdo novo", sha(await get(dstRaw, B, "ile/storage/avatars/casa-1/logo.png")) === sha(OBJ["avatars/casa-1/logo.png"]) && sha(await get(dstRaw, B, `ile/storage-versoes/avatars/casa-1/logo.png/${sha(novoConteudo).slice(0, 16)}`)) === sha(novoConteudo));
ok("objeto apagado na origem CONTINUA no backup (append-only)", sha(await get(dstRaw, B, "ile/storage/docs/a/b/c/d.bin")) === sha(OBJ["docs/a/b/c/d.bin"]));
ok("NENHUM comando de apagar ou sobrescrever foi enviado ao destino (só List/Head/Put em chaves novas)", !comandos.some((c) => /Delete/.test(c)) && comandos.every((c) => /^(ListObjectsV2|HeadObject|PutObject|GetObject)Command$/.test(c)), [...new Set(comandos)].join(","));
const v3 = await verificar({ src, dst, destinoBucket: B, prefixo: P, manifesto: m3.manifesto });
ok("verificação da rodada 3 sem problemas (a versão nova aparece como versão; nada da origem falta no backup)", v3.problemas.length === 0 && v3.faltandoNoBackup === 0, JSON.stringify(v3));

// ---- corrupção detectada ----
await put(dstRaw, B, "ile/storage/docs/ritual/ata.pdf", Buffer.concat([OBJ["docs/ritual/ata.pdf"].subarray(0, 100), randomBytes(5_999_900)]));   // mesmo tamanho, conteúdo diferente
const vc = await verificar({ src, dst, destinoBucket: B, prefixo: P, manifesto: m1.manifesto });
ok("corrupção silenciosa (mesmo tamanho) é detectada pelo sha256 do manifesto", vc.problemas.some((p) => /sha256 difere.*ata\.pdf/.test(p)), JSON.stringify(vc.problemas));
const vc3 = await verificar({ src, dst, destinoBucket: B, prefixo: P, manifesto: m3.manifesto });
ok("e também pelo ETag quando o manifesto não tem sha256 (objeto 'ignorado')", vc3.problemas.some((p) => /ata\.pdf/.test(p)), JSON.stringify(vc3.problemas));
await put(dstRaw, B, "ile/storage/docs/ritual/ata.pdf", OBJ["docs/ritual/ata.pdf"]);  // conserto de teste
await dstRaw.send(new DeleteObjectCommand({ Bucket: B, Key: "ile/storage/docs/vazio.txt" }));   // (ação de TESTE, fora do código do backup)
const va = await verificar({ src, dst, destinoBucket: B, prefixo: P, manifesto: m3.manifesto });
ok("objeto sumido do backup é detectado", va.problemas.some((p) => /ausente no destino.*vazio\.txt/.test(p)) && va.faltandoNoBackup >= 1, JSON.stringify(va.problemas));
await put(dstRaw, B, "ile/storage/docs/vazio.txt", Buffer.alloc(0));

// ---- restauração dos bytes num S3 alvo descartável, com metadados num PostgreSQL descartável ----
const r = await restaurar({ dst, destinoBucket: B, prefixo: P, alvo, manifesto: m3.manifesto });
ok("restauração (estado original, sem versões): sem problemas e com o objeto novo", r.problemas.length === 0 && r.restaurados === 5, JSON.stringify(r));
ok("bytes restaurados idênticos (sha256), inclusive o 6 MB e o vazio", sha(await get(alvo, "docs", "ritual/ata.pdf")) === sha(OBJ["docs/ritual/ata.pdf"]) && (await get(alvo, "docs", "vazio.txt")).length === 0 && sha(await get(alvo, "avatars", "casa-1/logo.png")) === sha(OBJ["avatars/casa-1/logo.png"]));
const r2 = await restaurar({ dst, destinoBucket: B, prefixo: P, alvo: criarCliente({ endpoint: "http://127.0.0.1:47803", ...cred }), manifesto: m3.manifesto, incluirVersoes: true });
ok("restauração 'mais recente' põe a versão nova no lugar do original", sha(await get(alvo, "avatars", "casa-1/logo.png")) === sha(novoConteudo) && r2.problemas.length === 0);
await put(alvo, "avatars", "casa-1/logo.png", OBJ["avatars/casa-1/logo.png"]);

const r1 = await restaurar({ dst, destinoBucket: B, prefixo: P, alvo, manifesto: m1.manifesto });
ok("o que foi apagado na origem ainda é recuperável restaurando um manifesto anterior (rodada 1)", r1.problemas.length === 0 && sha(await get(alvo, "docs", "a/b/c/d.bin")) === sha(OBJ["docs/a/b/c/d.bin"]));
// metadados: storage.objects → pg_dump → pg_restore → conferência cruzada com os bytes restaurados
const { c: su } = await freshDb("vfstor1", { with64: true, supabaseDefaults: true, cronExtension: true, max: 242 });
await su.query("insert into storage.buckets(id,name) values ('avatars','avatars'),('docs','docs') on conflict do nothing");
const meta = [["avatars", "casa-1/logo.png", OBJ["avatars/casa-1/logo.png"].length], ["avatars", "a b/ação ç.jpg", 1234], ["docs", "ritual/ata.pdf", 6_000_000], ["docs", "vazio.txt", 0], ["docs", "novo.txt", 999]];   // estado ATUAL da origem (d.bin foi apagado lá, e a linha de metadados some junto)
for (const [b, n, s] of meta) await su.query("insert into storage.objects(bucket_id,name,metadata) values ($1,$2,$3)", [b, n, JSON.stringify({ size: s })]);
const pg = { PGHOST: "127.0.0.1", PGPORT: "5544", PGUSER: "postgres" };
const dump = join(base, "m.dump"); const d1 = spawnSync("pg_dump", ["-Fc", "--no-owner", "--schema=public", "--schema=auth", "--schema=storage", "-f", dump, "vfstor1"], { env: { ...process.env, ...pg } });
const { c: dc } = await freshDb("vfstor2", { with64: true, supabaseDefaults: true, cronExtension: true, max: 242 }); await dc.query("truncate storage.objects, storage.buckets cascade"); await dc.end();   // (roteiro: num projeto novo as linhas padrão de buckets são removidas antes da restauração de dados)  destino descartável com a estrutura das migrations (como em backup_restore_local)
const rsAll = ["storage"].map((n) => spawnSync("pg_restore", ["--no-owner", "--no-privileges", "--disable-triggers", "--data-only", "-n", n, "-d", "vfstor2", dump], { env: { ...process.env, ...pg }, encoding: "utf8" }));   // a cadeia completa Auth → public → storage já é provada em backup_restore_local (20/20); aqui só o que liga metadados e bytes
const rs = { status: rsAll.every((x) => x.status === 0) ? 0 : 1, stderr: rsAll.map((x) => x.stderr).join(" ") };
const c2 = await connect("vfstor2"); const linhas = (await c2.query("select bucket_id, name, (metadata->>'size')::bigint as size from storage.objects order by 1,2")).rows; await c2.end();
ok("metadados restaurados do dump (schema storage) sem erro; 5 linhas de storage.objects", d1.status === 0 && rs.status === 0 && linhas.length === 5, rs.stderr?.slice(0, 200));
const cm = await conferirMetadados({ alvo, linhas: linhas.map((l) => ({ ...l, size: Number(l.size) })) });
ok("conferência cruzada: toda linha de metadados restaurada tem os bytes, com o mesmo tamanho", cm.ok === 5 && cm.faltando.length === 0 && cm.tamanhoDiferente.length === 0, JSON.stringify(cm));
const cm2 = await conferirMetadados({ alvo, linhas: [...linhas.map((l) => ({ ...l, size: Number(l.size) })), { bucket_id: "docs", name: "fantasma.txt", size: 1 }, { bucket_id: "docs", name: "vazio.txt", size: 9 }] });
ok("a conferência acusa linha sem bytes e tamanho divergente", cm2.faltando.includes("docs/fantasma.txt") && cm2.tamanhoDiferente.includes("docs/vazio.txt"));
ok("credenciais nunca aparecem nos relatórios", !JSON.stringify([m1, m3, r, cm]).includes("S3RVER"));

// ---- cifrado: é assim que a linha de comando grava (chave pública no runner; a privada só na restauração) ----
const par = spawnSync("age-keygen", [], { encoding: "utf8" }), pub = /public key: (age1\S+)/.exec(par.stdout + par.stderr)[1], chaveArq = join(base, "chave.txt"); writeFileSync(chaveArq, par.stdout);
{
  const lidos = [], srcE = { send: (c) => { if (c.constructor.name === "GetObjectCommand") lidos.push(c.input.Key); return src.send(c); } };
  const rod = (h, s = srcE) => copiar({ src: s, dst, destinoBucket: B, prefixo: "cif", agora: new Date(T0.getTime() + h * 3600e3), cifrar: cifradorAge(pub) });
  const segredo = Buffer.from("laudo confidencial da casa ".repeat(500)); await put(src, "docs", "laudo.txt", segredo);
  const e1 = await rod(10), n = e1.resumo.copiados, bruto = await get(dstRaw, B, "cif/storage/docs/laudo.txt.age");
  ok("cifrado: tudo copiado e nada legível no destino", e1.resumo.falhas === 0 && n === 6 && !bruto.includes("confidencial") && bruto.subarray(0, 21).toString() === "age-encryption.org/v1");
  const ve = await verificar({ src, dst, destinoBucket: B, prefixo: "cif", manifesto: e1.manifesto }); ok("cifrado: verificação sem a chave privada, 0 problemas", ve.conferidos === n && !ve.problemas.length, JSON.stringify(ve));
  lidos.length = 0; const e2 = await rod(11); ok("cifrado: rodada sem mudança não baixa nada da origem", e2.resumo.ignorados === n && lidos.length === 0, JSON.stringify(e2.resumo));
  const troca = randomBytes(7000); await put(src, "docs", "laudo.txt", troca);
  const e3 = await rod(12); lidos.length = 0; const e4 = await rod(13);
  ok("arquivo trocado na origem vira versão UMA vez e não é baixado de novo a cada hora", e3.resumo.versoes === 1 && e4.resumo.versoes === 0 && e4.resumo.ignorados === n && lidos.length === 0, JSON.stringify([e3.resumo, e4.resumo, lidos]));
  const semChave = await restaurar({ dst, destinoBucket: B, prefixo: "cif", alvo, manifesto: e4.manifesto }).catch((e) => e.message); ok("sem a chave privada a restauração é recusada com clareza", /chave privada/.test(semChave));
  const re = await restaurar({ dst, destinoBucket: B, prefixo: "cif", alvo, manifesto: e4.manifesto, incluirVersoes: true, decifrar: decifradorAge(chaveArq) });
  ok("cifrado: restaura bytes idênticos, com a versão mais recente", re.restaurados === n && !re.problemas.length && sha(await get(alvo, "docs", "laudo.txt")) === sha(troca) && (await get(alvo, "docs", "vazio.txt")).length === 0, JSON.stringify(re));
  const outra = spawnSync("age-keygen", [], { encoding: "utf8" }).stdout, oArq = join(base, "outra.txt"); writeFileSync(oArq, outra);
  const rx = await restaurar({ dst, destinoBucket: B, prefixo: "cif", alvo, manifesto: e4.manifesto, decifrar: decifradorAge(oArq) }); ok("chave privada errada: nada restaurado, tudo acusado", rx.restaurados === 0 && rx.problemas.length === n);
  ok("identificação para log não revela o nome", !/laudo/.test(paraLog("docs", "laudo.txt")));
}

// linha de comando que o workflow usa (backup + verificação), contra os mesmos servidores
{
  const envC = { ...process.env, BACKUP_AGE_RECIPIENT: pub, BACKUP_RCLONE_REMOTE: "DEST:bkp/cli", BACKUP_DEST_ENDPOINT: "http://127.0.0.1:47802", BACKUP_DEST_ACCESS_KEY_ID: "S3RVER", BACKUP_DEST_SECRET_ACCESS_KEY: "S3RVER", BACKUP_S3_ENDPOINT: "http://127.0.0.1:47801", BACKUP_S3_ACCESS_KEY_ID: "S3RVER", BACKUP_S3_SECRET_ACCESS_KEY: "S3RVER" };
  const rodar = (env) => new Promise((res) => { const p = spawn("node", ["scripts/backup/storage_bytes.mjs", "backup"], { env }); let stdout = "", stderr = ""; p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d)); p.on("close", (status) => res({ status, stdout, stderr })); });   // assíncrono: os servidores S3 vivem neste processo
  const c1 = await rodar(envC);
  ok("CLI do workflow: copia, verifica e sai com 0, sem imprimir credenciais", c1.status === 0 && /verificação: \d+ conferidos, 0 problema/.test(c1.stdout) && !/S3RVER/.test(c1.stdout + c1.stderr), c1.stdout + c1.stderr);
  await put(dstRaw, B, "cli/storage/docs/novo.txt.age", Buffer.alloc((await get(dstRaw, B, "cli/storage/docs/novo.txt.age")).length));
  const cx = await rodar(envC); ok("CLI: arquivo corrompido no backup reprova SEM mostrar nomes (o log do repositório é público)", cx.status === 1 && /ETag difere: 1 arquivo/.test(cx.stdout) && !/novo\.txt|laudo|casa-1/.test(cx.stdout + cx.stderr), cx.stdout);
  const cs = await rodar({ ...envC, BACKUP_AGE_RECIPIENT: "" }); ok("CLI sem chave pública: recusa (nunca envia arquivo aberto)", cs.status === 1 && /só saem cifrados/.test(cs.stdout));
  const c2 = await rodar({ ...envC, BACKUP_DEST_ENDPOINT: "http://127.0.0.1:1" });
  ok("CLI com destino inacessível: falha (exit 1) com mensagem clara", c2.status === 1 && /::error::/.test(c2.stdout), c2.stdout.slice(0, 160));
}
await su.end(); for (const s of [sOrig, sBkp, sAlvo]) await new Promise((res) => s.close(res)); rmSync(base, { recursive: true, force: true });
console.log(`\n${total - bad}/${total} verificações passaram`); process.exit(bad ? 1 : 0);
