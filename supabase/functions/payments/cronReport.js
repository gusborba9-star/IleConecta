// Relatório de conclusão das rotinas: a função diz ao banco o que de fato fez (cron_run_finish). Só isso conclui a execução; enfileirar ou responder HTTP não conclui.
// Cópia idêntica em cada função chamada por rotina (cada uma é publicada sozinha); um teste garante que são iguais.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** run_id enviado pelo banco no corpo da chamada (ausente/ inválido = chamada manual ou antiga: nada a relatar). */
export function runIdOf(body) {
  const v = body && typeof body === "object" ? body.run_id : null;
  return typeof v === "string" && UUID.test(v) ? v : null;
}

/** Resume o resultado da rotina em { processed, failed, skipped } sem inventar números: o que não é número não conta. */
export function summarize(result) {
  const r = result && typeof result === "object" ? result : {};
  const num = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : null);
  const failed = num(r.failed) ?? (Array.isArray(r.errors) ? r.errors.length : num(r.errors)) ?? 0;
  const skipped = num(r.skipped) ?? 0;
  let processed = 0;
  for (const [k, v] of Object.entries(r)) if (!["failed", "errors", "skipped", "ms", "status"].includes(k)) processed += num(v) ?? 0;
  return { processed, failed, skipped };
}

/** 'falhou' quando houve erro e nada foi feito; 'ok' caso contrário (o banco marca 'parcial' se houve falhas junto de sucessos). */
export function outcomeOf({ processed, failed }, threw = false) {
  return threw || (failed > 0 && processed === 0) ? "falhou" : "ok";
}

/** Relata ao banco. Nunca lança: falha ao relatar vira "sem_conclusao" no banco, que é o que de fato aconteceu. */
export async function reportRun(admin, runId, result, error = null) {
  if (!runId) return false;
  try {
    const s = summarize(result);
    const out = outcomeOf(s, error !== null);
    const { error: e } = await admin.rpc("cron_run_finish", { p_run: runId, p_outcome: out, p_processed: s.processed, p_failed: s.failed, p_skipped: s.skipped, p_detail: error ? { erro: String(error).slice(0, 180) } : {} });
    return !e;
  } catch (_) {
    return false;
  }
}
