// Bucket de evidências no Backblaze B2 para a vigia: ler, gravar e listar pela API S3, assinando com AWS V4 (WebCrypto, sem dependências). Mesma interface do binding que a vigia usa nos testes.
const enc = new TextEncoder(), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""), sha = async (t) => hex(await crypto.subtle.digest("SHA-256", enc.encode(t)));
const hmac = async (k, t) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", typeof k === "string" ? enc.encode(k) : k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), enc.encode(t)));
const uri = (t) => encodeURIComponent(t).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export function balde(env) {
  const { EVIDENCIA_ENDPOINT: ep, EVIDENCIA_ACCESS_KEY_ID: id, EVIDENCIA_SECRET_ACCESS_KEY: segredo, EVIDENCIA_BUCKET: b } = env, m = /^https:\/\/s3\.([a-z]{2}-[a-z]+-\d{3})\.backblazeb2\.com$/.exec(ep ?? ""), regiao = m?.[1] ?? (/^http:\/\/127\.0\.0\.1:\d+$/.test(ep ?? "") ? "us-east-1" : null);
  if (!regiao || !id || !segredo || !b) throw new Error("bucket de evidências não configurado");
  // a chave de assinatura vale o dia inteiro: calculada uma vez por rodada (o plano grátis da Cloudflare dá 10 ms de processamento)
  let doDia = null; const chaveDoDia = (dia) => { if (doDia?.dia !== dia) doDia = { dia, k: (async () => { let k = `AWS4${segredo}`; for (const p of [dia, regiao, "s3", "aws4_request"]) k = await hmac(k, p); return k; })() }; return doDia.k; };
  async function pedir(metodo, chave, q = {}, corpo = "") {
    const u = new URL(ep), caminho = `/${uri(b)}${chave ? `/${chave.split("/").map(uri).join("/")}` : ""}`, qs = Object.keys(q).sort().map((k) => `${uri(k)}=${uri(q[k])}`).join("&"), data = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ""), dia = data.slice(0, 8), h = await sha(corpo), hs = "host;x-amz-content-sha256;x-amz-date";
    const alvo = `${dia}/${regiao}/s3/aws4_request`, can = [metodo, caminho, qs, `host:${u.host}`, `x-amz-content-sha256:${h}`, `x-amz-date:${data}`, "", hs, h].join("\n");
    const ass = hex(await hmac(await chaveDoDia(dia), ["AWS4-HMAC-SHA256", data, alvo, await sha(can)].join("\n")));
    for (let i = 1; ; i++) {
      const r = await fetch(`${ep}${caminho}${qs ? `?${qs}` : ""}`, { method: metodo, redirect: "manual", signal: AbortSignal.timeout(15000), headers: { Authorization: `AWS4-HMAC-SHA256 Credential=${id}/${alvo}, SignedHeaders=${hs}, Signature=${ass}`, "x-amz-content-sha256": h, "x-amz-date": data }, ...(metodo === "PUT" ? { body: corpo } : {}) });
      if (r.ok || r.status === 404) return r;
      if (i >= 3 || !(r.status === 429 || r.status >= 500)) throw new Error(`B2 respondeu ${r.status}`); await new Promise((x) => setTimeout(x, 300 * i));
    }
  }
  return {
    get: async (k) => { const r = await pedir("GET", k); if (r.status === 404) { if (/NoSuchBucket/.test(await r.text())) throw new Error("bucket de evidências não existe"); return null; } return r; },
    put: async (k, v) => { const r = await pedir("PUT", k, {}, v); if (!r.ok) throw new Error(`B2 respondeu ${r.status}`); },
    list: async ({ prefix, limit = 1000 }) => { const r = await pedir("GET", "", { "list-type": "2", "max-keys": String(limit), prefix }); if (!r.ok) throw new Error(`B2 respondeu ${r.status}`); return { objects: [...(await r.text()).matchAll(/<Key>([^<]*)<\/Key>/g)].map((x) => ({ key: x[1] })) }; },
  };
}
