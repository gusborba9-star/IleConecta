#!/bin/bash
# Sobe a pilha local do Supabase no diretório atual e publica os endereços/chaves LOCAIS (descartáveis) para os passos seguintes do CI.
set -euo pipefail
for t in 1 2 3; do supabase start -x "studio,imgproxy,edge-runtime,logflare,vector,postgres-meta,mailpit$([ -n "${PILHA_COM_POOLER:-}" ] || echo ,supavisor)" && break; [ "$t" = 3 ] && exit 1; echo "nova tentativa (limite do registro de imagens)"; sleep 30; done
supabase status -o json > /tmp/pilha/status.json 2>/dev/null
node -e '
const s = JSON.parse(require("fs").readFileSync("/tmp/pilha/status.json", "utf8").replace(/^[^{]*/, ""));
const g = (...k) => { for (const x of k) if (s[x]) return s[x]; throw new Error("status sem " + k.join("/") + "; há: " + Object.keys(s).join(",")); };
const api = g("API_URL");
const o = { PILHA_API_URL: api, PILHA_DB_URL: g("DB_URL"), PILHA_ANON_KEY: g("ANON_KEY"), PILHA_SERVICE_KEY: g("SERVICE_ROLE_KEY"), PILHA_S3_URL: s.STORAGE_S3_URL || s.S3_PROTOCOL_URL || api + "/storage/v1/s3",
  PILHA_S3_KEY: g("S3_PROTOCOL_ACCESS_KEY_ID"), PILHA_S3_SECRET: g("S3_PROTOCOL_ACCESS_KEY_SECRET"), PILHA_S3_REGION: s.S3_PROTOCOL_REGION || "local" };
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(o.PILHA_API_URL)) throw new Error("endereço não local");
require("fs").appendFileSync(process.env.GITHUB_ENV, Object.entries(o).map(([k, v]) => k + "=" + v).join("\n") + "\n");
'
