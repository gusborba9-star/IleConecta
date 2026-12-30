import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createCoalescingFetch } from "@/lib/coalesceFetchCore";
import { backendAllowed } from "@/lib/envGuardCore";
import { MFA_EVENT, responseAsksMfa } from "@/lib/mfaCore.js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** true quando as variaveis de ambiente do Supabase estao configuradas. */
export const isSupabaseConfigured = Boolean(
  url && anonKey && backendAllowed(url, typeof window !== "undefined" ? window.location.hostname : ""),
);

// Recusa por falta do segundo fator, venha da tela que vier: avisa a janela do código (MfaDialog). A resposta segue igual para quem chamou.
const netFetch: typeof fetch = async (i, o) => {
  const res = await fetch(i, o);
  if (res.status === 403) void responseAsksMfa(typeof i === "string" ? i : i instanceof URL ? i.href : i.url, res).then((yes) => { if (yes) window.dispatchEvent(new Event(MFA_EVENT)); });
  return res;
};

/**
 * Cliente Supabase do navegador (somente chave publica/anon; a seguranca vem das politicas RLS).
 * Fica null enquanto as variaveis nao existem, para o app continuar funcionando em modo demo.
 */
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url as string, anonKey as string, { global: { fetch: createCoalescingFetch(netFetch, anonKey) } })
  : null;
