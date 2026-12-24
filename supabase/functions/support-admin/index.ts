// Suporte (lado do servidor que precisa de poder sobre o login): senha, confirmação de e-mail, estado da conta e exclusões.
// Duas portas: (1) administrador logado (cabeçalho Authorization); (2) rotina do banco (cabeçalho x-push-secret, guardado no Vault).
// Regras em core.js. Segredos: os do próprio Supabase (URL, chave de serviço e chave pública).
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { reportRun, runIdOf } from "./cronReport.js";
import { SupportError, runAdminAction, runDeletions, runMfaRecovery, safeEqual } from "./core.js";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const STRIPE_SECRET = Deno.env.get("PLATFORM_STRIPE_SECRET_KEY") ?? "";
const admin = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });

// Registra uma falha inesperada para o painel "Saúde da plataforma" (nunca atrapalha a resposta).
async function logFalha(source: string, detail: string) {
  try { await admin.rpc("log_system_event", { p_kind: "funcao_erro", p_source: source, p_detail: detail }); } catch { /* sem registro */ }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = async (name: string, args: Record<string, unknown>): Promise<any> => {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
};

// Esquece o cartão / cliente no Stripe. "Já não existe" conta como feito; qualquer outra falha lança (fica na fila e repete).
async function removeAtProvider(provider: string, kind: string, ref: string) {
  if (provider !== "stripe") throw new Error("provedor_desconhecido");
  if (!STRIPE_SECRET) throw new Error("chave_do_provedor_ausente");
  const id = encodeURIComponent(ref);
  const res = kind === "customer"
    ? await fetch(`https://api.stripe.com/v1/customers/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${STRIPE_SECRET}` } })
    : await fetch(`https://api.stripe.com/v1/payment_methods/${id}/detach`, { method: "POST", headers: { Authorization: `Bearer ${STRIPE_SECRET}`, "Content-Type": "application/x-www-form-urlencoded" }, body: "" });
  if (res.ok) return;
  const body = await res.json().catch(() => ({}));
  const code = String(body?.error?.code ?? "");
  const msg = String(body?.error?.message ?? "");
  if (res.status === 404 || code === "resource_missing" || /No such|not attached/i.test(msg)) return;
  throw new Error(`stripe_${res.status}_${code || "erro"}`);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "metodo_nao_permitido" }, 405);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* corpo vazio */ }

  try {
    // porta da rotina
    const secret = req.headers.get("x-push-secret");
    if (secret !== null) {
      const { data: cfg } = await admin.rpc("push_config");
      if (!cfg?.webhook_secret || !safeEqual(secret, cfg.webhook_secret)) return json({ error: "nao_autorizado" }, 401);
      if (body.action !== "run_deletions") return json({ error: "acao_invalida" }, 400);
      let result;
      try {
        result = await runDeletions({
          rpc,
          authAdmin: admin.auth.admin,
          storage: { remove: (bucket: string, paths: string[]) => admin.storage.from(bucket).remove(paths) },
          randomPassword: () => crypto.randomUUID() + crypto.randomUUID(),
          provider: { remove: removeAtProvider },
        });
      } catch (e) {
        await reportRun(admin, runIdOf(body), null, String(e));
        throw e;
      }
      await reportRun(admin, runIdOf(body), result);
      return json(result);
    }

    // porta do administrador
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "nao_autorizado" }, 401);
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: "nao_autorizado" }, 401);
    const asUser = createClient(SB_URL, SB_ANON, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
    if (body.action === "mfa_recovery_execute") {
      return json(await runMfaRecovery({
        isOwner: async () => Boolean((await asUser.rpc("admin_can", { p_module: "dono" })).data),
        actorId: u.user.id,
        authAdmin: admin.auth.admin,
        getRequest: async (id: string) => (await admin.from("mfa_recovery_requests").select("id, user_id, status, eligible_at").eq("id", id).maybeSingle()).data,
        rpc,
      }, body));
    }
    const result = await runAdminAction({
      isAdmin: async () => Boolean((await asUser.rpc("admin_can", { p_module: "suporte" })).data),
      actorId: u.user.id,
      authAdmin: admin.auth.admin,
      authPublic: createClient(SB_URL, SB_ANON, { auth: { persistSession: false } }).auth,
      rpc,
    }, body);
    return json(result);
  } catch (e) {
    if (e instanceof SupportError) return json({ error: e.code, message: e.message }, e.status);
    console.error("support-admin", e instanceof Error ? e.message : e);
    await logFalha("support-admin", e instanceof Error ? e.message : String(e));
    return json({ error: "erro_interno" }, 500);
  }
});
