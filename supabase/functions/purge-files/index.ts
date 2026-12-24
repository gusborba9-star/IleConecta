// Apaga de verdade os arquivos vencidos do armazenamento e depois limpa as referências no banco.
// Chamada só pelo agendador do banco (pg_cron), com o segredo no cabeçalho x-push-secret (guardado no Vault).
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { reportRun, runIdOf } from "./cronReport.js";
import { safeEqual } from "./secret.js";
import { runPurge } from "./core.js";

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "metodo_nao_permitido" });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: cfg } = await admin.rpc("push_config");
  const sent = req.headers.get("x-push-secret") ?? "";
  if (!cfg?.webhook_secret || !safeEqual(sent, cfg.webhook_secret)) return json(401, { error: "nao_autorizado" });

  const cbody = await req.json().catch(() => ({}));
  const out = await runPurge({
    rpc: async (fn: string, args: Record<string, unknown>) => { try { return await admin.rpc(fn, args); } catch (e) { return { data: null, error: e }; } },
    remove: (bucket: string, paths: string[]) => admin.storage.from(bucket).remove(paths),
  });
  await reportRun(admin, runIdOf(cbody), out.body, out.status >= 500 ? `HTTP ${out.status}` : null);
  return json(out.status, out.body);
});
