import { supabase } from "@/lib/supabase";
import { toHandoff, type Handoff } from "@/lib/handoffCore";

/** Estado do atendimento da conversa (quem está com ela). Qualquer falha vira "automação": nunca bloqueia o chat. */
export async function fetchHandoff(conversationId: string): Promise<Handoff> {
  if (!supabase) return toHandoff(null);
  const { data, error } = await supabase.rpc("conversation_handoff_state", { p_conv: conversationId });
  if (error) return toHandoff(null);
  return toHandoff(Array.isArray(data) ? data[0] : data);
}

/** A casa (ou a equipe com permissão) assume a conversa: a assistente para de responder. */
export async function takeConversation(conversationId: string): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.rpc("handoff_take", { p_conv: conversationId });
  return !error;
}

export interface Colleague { id: string | null; name: string }
/** Quem pode receber esta conversa (a titular e a equipe que responde). Vazio quando não há ninguém, ou antes da 0247. */
export async function fetchColleagues(conversationId: string): Promise<Colleague[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc("handoff_colleagues", { p_conv: conversationId });
  if (error) return [];
  return ((data as { staff_id: string | null; name: string; titular: boolean }[] | null) ?? []).map((r) => ({ id: r.staff_id, name: r.titular ? "Titular da casa" : String(r.name) }));
}
/** Passa a conversa a outra pessoa da casa: ela é avisada e a assistente continua parada. Devolve o erro em português, ou null. */
export async function transferConversation(conversationId: string, to: string | null): Promise<string | null> {
  if (!supabase) return "Sem conexão.";
  const { error } = await supabase.rpc("handoff_transfer", { p_conv: conversationId, p_to: to });
  return !error ? null : /não pode receber/.test(error.message) ? error.message : "Não foi possível passar a conversa. Tente de novo.";
}

/** Devolve a conversa à assistente. */
export async function releaseConversation(conversationId: string): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.rpc("handoff_release", { p_conv: conversationId });
  return !error;
}
