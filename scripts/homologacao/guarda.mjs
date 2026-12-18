// Trava de segurança de TODA ferramenta de homologação: recusa o Supabase de produção e exige confirmação explícita.
// Núcleo puro (sem rede). Nenhuma ferramenta daqui deve conectar a um projeto sem passar por assertHomologTarget.
export const PROD_REF = "filsjhnfrpnqukedlkhf";
const LOCAL = new Set(["localhost", "127.0.0.1", "::1"]);

export function assertHomologTarget({ url, ref, confirm } = {}) {
  const blob = `${url ?? ""} ${ref ?? ""} ${confirm ?? ""}`.toLowerCase();
  if (blob.includes(PROD_REF)) throw new Error("RECUSADO: o alvo é o projeto de PRODUÇÃO.");
  if (!url || !ref) throw new Error("RECUSADO: informe url e ref do projeto de homologação.");
  if (!/^[a-z0-9]{20}$/.test(ref)) throw new Error("RECUSADO: ref inválido (esperado 20 caracteres minúsculos).");
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { throw new Error("RECUSADO: url inválida."); }
  if (!LOCAL.has(host) && host !== `${ref}.supabase.co`) throw new Error("RECUSADO: o host não corresponde ao ref informado.");
  if (confirm !== `HOMOLOGACAO:${ref}`) throw new Error(`RECUSADO: confirmação ausente (esperado exatamente "HOMOLOGACAO:${ref}").`);
  return { url, ref, host };
}
