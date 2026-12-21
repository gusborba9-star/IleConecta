export const PROD_SUPABASE_REF: string;
export const PROD_HOSTS: string[];
export function isProdSupabaseUrl(url: unknown): boolean;
export function backendAllowed(url: string | undefined, host: string): boolean;
export function serverBackendAllowed(url: string | undefined, vercelEnv: string | undefined): boolean;
export function shouldBlockProdBackend(url: string | undefined, vercelEnv: string | undefined): boolean;
