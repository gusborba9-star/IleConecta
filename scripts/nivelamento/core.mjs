// Núcleo puro do controle de nivelamento GitHub × Vercel × Supabase (sem rede, sem banco): testável em Node.
export const norm = (s) => String(s ?? "").replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
export const normSrc = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Aceita o JSON puro (array) ou o envelope de resultado do execute_sql (<untrusted-data-…>[...]</untrusted-data-…>). */
export function parseRows(text) {
  const t = typeof text === "string" ? text : JSON.stringify(text);
  let body = t;
  try { const j = JSON.parse(t); if (Array.isArray(j)) return j; if (typeof j?.result === "string") body = j.result; } catch { /* segue */ }
  const m = body.match(/<untrusted-data-[^>]*>\s*(\[[\s\S]*\])\s*<\/untrusted-data/);
  if (!m) throw new Error("resultado sem lista de linhas");
  return JSON.parse(m[1]);
}

/** Compara dois conjuntos {kind,name,h}. Divergência aceita = "kind|name" com justificativa registrada. */
export function diffFingerprints(host, repo, aceitas = {}) {
  const key = (r) => `${r.kind}|${r.name}`;
  const H = new Map(host.map((r) => [key(r), r.h])), R = new Map(repo.map((r) => [key(r), r.h]));
  const out = { iguais: 0, soHospedado: [], soRepositorio: [], diferentes: [], aceitas: [] };
  for (const [k, h] of H) {
    if (!R.has(k)) { (aceitas[k] ? out.aceitas : out.soHospedado).push(k); continue; }
    if (R.get(k) === h) out.iguais++; else (aceitas[k] ? out.aceitas : out.diferentes).push(k);
  }
  for (const k of R.keys()) if (!H.has(k)) (aceitas[k] ? out.aceitas : out.soRepositorio).push(k);
  for (const l of [out.soHospedado, out.soRepositorio, out.diferentes, out.aceitas]) l.sort();
  out.sincronizado = !out.soHospedado.length && !out.soRepositorio.length && !out.diferentes.length;
  return out;
}

/** Funções de borda: arquivos do hospedado × arquivos do repositório (mapa nome→conteúdo), por basename. */
export function diffFunction(hostFiles, repoFiles) {
  const base = (n) => n.split("/").pop();
  const R = new Map(Object.entries(repoFiles).map(([n, c]) => [base(n), c]));
  const res = { iguais: [], diferentes: [], semArquivoNoRepositorio: [] };
  for (const f of hostFiles) {
    const b = base(f.name);
    if (!R.has(b)) res.semArquivoNoRepositorio.push(b);
    else (normSrc(R.get(b)) === normSrc(f.content) ? res.iguais : res.diferentes).push(b);
  }
  return res;
}
