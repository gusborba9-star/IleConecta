import { supabase } from "@/lib/supabase";
import { openCase } from "@/lib/support";
import { asSupportCase, type ContentTable } from "@/lib/contentReportsCore";

export interface ContentTarget {
  table: ContentTable;
  /** Id do conteúdo; para a página da casa, o id da CONTA dona. */
  id: string;
  excerpt?: string;
  path: string;
  /** Conta de quem publicou. */
  author?: string | null;
}
const missing = (e: { code?: string } | null) => e?.code === "PGRST202"; // a função chega ao banco com a 0245
const text = (e: { message?: string }) => (e.message && !/^(Failed|TypeError)/.test(e.message) ? e.message : "Não foi possível enviar agora. Tente de novo.");

/** Envia a denúncia. Devolve o erro em português, ou null. */
export async function reportContent(t: ContentTarget, reason: string, details: string): Promise<string | null> {
  if (!supabase) return "Disponível só com conta real.";
  let id = t.id;
  if (t.table === "houses") {
    const { data } = await supabase.from("houses").select("id").eq("owner_id", t.id).maybeSingle();
    if (!data) return "Esta casa não está mais disponível.";
    id = String(data.id);
  }
  const { error } = await supabase.rpc("report_content", { p_table: t.table, p_id: id, p_reason: reason, p_details: details.trim() || null });
  if (!error) return null;
  if (!missing(error)) return text(error);
  const c = asSupportCase({ table: t.table, id, reason, details, excerpt: t.excerpt, path: t.path });
  const r = await openCase({ ...c, contextType: null, contextId: null, subject: t.author ?? null, source: "pessoa" });
  return r.ok ? null : r.error ?? "Não foi possível enviar agora. Tente de novo.";
}

export interface ContentReportRow {
  target_table: ContentTable; target_id: string; house_id: string | null; house_name: string | null; house_owner: string | null; author_name: string | null; excerpt: string;
  n_reports: number; reasons: string[]; details: string[]; first_report: string; hidden: boolean; post_id: string | null;
}
/** null = o banco ainda não tem a 0245 (as denúncias estão chegando como chamados do suporte). */
export async function fetchContentReports(): Promise<ContentReportRow[] | null | string> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc("admin_content_reports");
  if (error) return missing(error) ? null : text(error);
  return (data as ContentReportRow[]) ?? [];
}
export async function decideContent(r: ContentReportRow, action: "manter" | "remover", note: string): Promise<string | null> {
  if (!supabase) return "Sem conexão.";
  const { error } = await supabase.rpc("admin_content_decide", { p_table: r.target_table, p_id: r.target_id, p_action: action, p_note: note.trim() || null });
  return error ? text(error) : null;
}

export interface VerifyRow { id: string; name: string; verified: boolean }
export async function searchHousesToVerify(q: string): Promise<VerifyRow[]> {
  if (!supabase) return [];
  let query = supabase.from("houses").select("id, name, verified").order("name").limit(20);
  const clean = q.trim().replace(/[%_,()\\]/g, " ").trim();
  if (clean) query = query.ilike("name", `%${clean}%`);
  const { data } = await query;
  return (data ?? []).map((h) => ({ id: String(h.id), name: String(h.name), verified: h.verified === true }));
}
export async function setHouseVerified(id: string, on: boolean, reason: string): Promise<string | null> {
  if (!supabase) return "Sem conexão.";
  const { error } = await supabase.rpc("admin_set_house_verified", { p_house: id, p_on: on, p_reason: reason });
  if (!error) return null;
  return missing(error) ? "O selo entra em uso com a próxima atualização do banco (0245)." : text(error);
}
