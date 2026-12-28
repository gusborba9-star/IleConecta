import { supabase } from "@/lib/supabase";
import { attributeRef } from "@/lib/promoAttribution";
import { subscribeLive } from "@/lib/live";

export interface Peer {
  id: string;
  name: string;
  avatar: string | null;
  isHouse: boolean;
  online: boolean;
}

export interface ConversationRow {
  id: string;
  otherId: string;
  otherName: string;
  otherAvatar: string | null;
  otherIsHouse: boolean;
  lastText: string | null;
  lastAt: string;
  lastFromAssistant: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  text: string;
  fromAssistant: boolean;
  createdAt: string;
  read: boolean;
  deliveredAt: string | null;
  deletedAt: string | null;
  attachmentPath: string | null;
  attachmentType: string | null;
  attachmentName: string | null;
  attachmentSize: number | null;
  /** Botão de pagamento que a assistente colocou no chat (ritual ou serviço da casa). */
  action: { target: "ritual" | "service" | "proposal"; id: string } | null;
  /** Nome de quem da equipe respondeu pela casa. */
  staffName: string | null;
}

export async function touchPresence(withDelivered = true): Promise<void> {
  if (!supabase) return;
  await supabase.rpc("touch_presence");
  if (withDelivered) await supabase.rpc("mark_delivered"); // ✓✓: o app está aberto, então o que chegou foi entregue
}

/** Marca como lidas as mensagens do outro nesta conversa (✓✓ colorido para ele). */
export async function markConversationRead(conversationId: string): Promise<void> {
  if (!supabase) return;
  await supabase.rpc("mark_conversation_read", { p_conv: conversationId });
}

/** Apaga a própria mensagem para todos (até 2 dias depois de enviada). */
export async function deleteMessage(id: string): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.rpc("delete_message", { p_id: id });
  return !error;
}

export async function fetchPeer(otherId: string): Promise<Peer | null> {
  if (!supabase) return null;
  const { data } = await supabase.rpc("peer_info", { p_other: otherId });
  const r = Array.isArray(data) ? data[0] : null;
  return r ? { id: String(r.id), name: String(r.name), avatar: r.avatar_url ?? null, isHouse: Boolean(r.is_house), online: Boolean(r.online) } : null;
}

export async function openConversation(otherId: string): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("open_conversation", { p_other: otherId });
  if (error || typeof data !== "string") return null;
  void attributeRef("conversation", data);
  return data;
}

/** `null` = a leitura falhou (quem chama mantém o que já mostrava); lista vazia = não há conversas. */
export async function listConversations(): Promise<ConversationRow[] | null> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc("my_conversations");
  if (error) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data as any[]) ?? []).map((r) => ({
    id: String(r.conversation_id),
    otherId: String(r.other_id),
    otherName: String(r.other_name),
    otherAvatar: r.other_avatar ?? null,
    otherIsHouse: Boolean(r.other_is_house),
    lastText: r.last_text ?? null,
    lastAt: String(r.last_at),
    lastFromAssistant: Boolean(r.last_from_assistant),
  }));
}

const MSG_COLS = "id, sender_id, text, from_assistant, created_at, read, delivered_at, deleted_at, attachment_path, attachment_type, attachment_name, attachment_size";

function toAction(v: unknown): ChatMessage["action"] {
  const a = v as { target?: unknown; id?: unknown } | null;
  return a && (a.target === "ritual" || a.target === "service" || a.target === "proposal") && typeof a.id === "string" ? { target: a.target, id: a.id } : null;
}

/** Quantas mensagens a conversa carrega por vez. */
export const MESSAGES_PAGE = 200;

/** As `limit` mensagens MAIS NOVAS da conversa, da mais antiga para a mais nova. (Pedir em ordem crescente com limite travava a conversa nas 200 primeiras.) `null` = a leitura falhou: a conversa na tela não pode ser trocada por uma vazia. */
export async function fetchMessages(conversationId: string, limit = MESSAGES_PAGE): Promise<ChatMessage[] | null> {
  if (!supabase) return [];
  const query = (cols: string) => supabase!.from("messages").select(cols).eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(limit);
  // Se a coluna "action" ainda não existe no banco, cai para a leitura sem ela.
  let res = await query(`${MSG_COLS}, action, staff_name`);
  if (res.error) res = await query(`${MSG_COLS}, action`);
  if (res.error) res = await query(MSG_COLS);
  if (res.error) return null;
  const rows = (res.data ?? []) as unknown as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  rows.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  return rows.map((m) => ({ id: String(m.id), senderId: String(m.sender_id), text: String(m.text), fromAssistant: Boolean(m.from_assistant), createdAt: String(m.created_at), read: Boolean(m.read), deliveredAt: m.delivered_at ?? null, deletedAt: m.deleted_at ?? null, attachmentPath: m.attachment_path ?? null, attachmentType: m.attachment_type ?? null, attachmentName: m.attachment_name ?? null, attachmentSize: m.attachment_size ?? null, action: toAction(m.action), staffName: m.staff_name ?? null }));
}

export type SendResult = "ok" | "blocked" | "error" | { limit: string };
/** Erro do banco → resultado do envio. O freio contra inundação (0253) traz a própria explicação. */
export function sendFailure(message: string | undefined): SendResult {
  const limit = /muitas_mensagens: (.+)/.exec(message ?? "")?.[1];
  return limit ? { limit } : message?.includes("blocked") ? "blocked" : "error";
}

/** Mensagem direta (sem assistente). "blocked" quando o destinatário bloqueou quem envia. */
export async function sendDirect(conversationId: string, senderId: string, text: string): Promise<SendResult> {
  if (!supabase) return "error";
  const { error } = await supabase.from("messages").insert({ conversation_id: conversationId, sender_id: senderId, text: text.slice(0, 2000), from_assistant: false });
  return error ? sendFailure(error.message) : "ok";
}

/** Avisa quando chegar mensagem nova (ou mudança de leitura/exclusão) em qualquer conversa minha. Devolve a função de cancelar. */
export function subscribeMessages(onChange: () => void): () => void {
  return subscribeLive("messages", onChange);
}

/** Eu bloqueei este contato? */
export async function fetchIBlocked(otherId: string): Promise<boolean> {
  if (!supabase) return false;
  const { data } = await supabase.rpc("chat_block_state", { p_other: otherId });
  return data === true;
}

export async function setBlocked(otherId: string, blocked: boolean): Promise<boolean> {
  if (!supabase) return false;
  const { error } = blocked ? await supabase.rpc("block_user", { p_other: otherId }) : await supabase.rpc("unblock_user", { p_other: otherId });
  return !error;
}

export const REPORT_REASONS = [
  { id: "spam", label: "Spam ou propaganda" },
  { id: "ofensa", label: "Ofensa ou assédio" },
  { id: "golpe", label: "Golpe ou pedido de dinheiro por fora" },
  { id: "conteudo_improprio", label: "Conteúdo impróprio" },
  { id: "outro", label: "Outro motivo" },
] as const;

export async function reportUser(otherId: string, reason: string, details: string, evidence: { path: string; name: string; type: string }[] = []): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.rpc("report_user", { p_other: otherId, p_reason: reason, p_details: details, p_evidence: evidence });
  return !error;
}
