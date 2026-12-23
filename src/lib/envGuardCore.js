// Guarda de ambiente (P0 17/12/2026): Preview e Development NÃO podem falar com o Supabase de produção.
// Regra: se a URL do Supabase é a de produção, só os endereços oficiais podem usá-la.
// Em qualquer outro endereço (preview da Vercel, localhost, etc.) o app abre em modo demo, sem backend.
export const PROD_SUPABASE_REF = "filsjhnfrpnqukedlkhf";
export const PROD_HOSTS = ["ileconecta.com.br", "www.ileconecta.com.br", "ile-conecta.vercel.app"];

export function isProdSupabaseUrl(url) {
  return typeof url === "string" && url.toLowerCase().includes(PROD_SUPABASE_REF);
}

/** true = pode usar o backend configurado. host vazio (servidor/SSR/teste sem janela) é tratado como NÃO oficial. */
export function backendAllowed(url, host) {
  if (!url) return false;
  if (!isProdSupabaseUrl(url)) return true; // homologação/local/mock: livre
  const h = String(host || "").toLowerCase().split(":")[0];
  return PROD_HOSTS.includes(h);
}

/** Versão para as funções serverless (api/*): só o ambiente "production" da Vercel usa o banco de produção. */
export function serverBackendAllowed(url, vercelEnv) {
  if (!url) return false;
  if (!isProdSupabaseUrl(url)) return true;
  return vercelEnv === "production";
}

/**
 * Proteção na CONSTRUÇÃO (novas publicações): Preview/Development da Vercel que herdariam a URL de produção são construídos SEM a URL e SEM a chave
 * (o app abre em modo demo, e o endereço de produção nem consta no pacote). VERCEL_ENV ausente (build local/CI) não bloqueia.
 */
export function shouldBlockProdBackend(url, vercelEnv) {
  return typeof vercelEnv === "string" && vercelEnv !== "" && vercelEnv !== "production" && isProdSupabaseUrl(url);
}
