// CI: suja o destino EMULADO como faria uma execução incompleta (lista de caminhos) ou quem roubou a chave de gravação (--ataque). Só 127.0.0.1.
import { PutObjectCommand } from "../backup/node_modules/@aws-sdk/client-s3/dist-cjs/index.js";
import { criarCliente, destinoDeRemote } from "../backup/storage_bytes.mjs";
import { entrar } from "../backup/b2.mjs";
const E = process.env, endpoint = E.BACKUP_DEST_ENDPOINT; if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint ?? "")) { console.log("recusado: só no emulador local"); process.exit(1); }
const { bucket, prefixo } = destinoDeRemote(E.BACKUP_RCLONE_REMOTE), k = { endpoint, id: E.BACKUP_DEST_ACCESS_KEY_ID, segredo: E.BACKUP_DEST_SECRET_ACCESS_KEY }, s3 = criarCliente({ endpoint, accessKeyId: k.id, secretAccessKey: k.segredo });
const lixo = (Key) => s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body: Buffer.from("lixo") }));
if (process.argv[2] !== "--ataque") { for (const p of process.argv.slice(2)) await lixo(`${prefixo}/${p}`); process.exit(0); }
const s = await entrar(k), l = await (await fetch(`${endpoint}/__ctl`, { method: "POST", body: JSON.stringify({ visiveis: [bucket, `${prefixo}/`] }) })).json(); let n = 0;
for (const [i, p] of l.entries()) { if (i % 2) await s.esconder(p); else await lixo(p); n++; }
console.log(`${n} arquivos escondidos ou sobrepostos`); process.exit(n > 5 ? 0 : 1);
