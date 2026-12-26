import { supabase } from "@/lib/supabase";
import { attributeRef } from "@/lib/promoAttribution";
import { subscribeLive } from "@/lib/live";
import { refundCancelled } from "@/lib/payments";

export type OrderStatus =
  | "aguardando_pagamento" | "confirmado" | "em_andamento" | "concluido" | "cancelado" | "expirado" | "reembolso_pendente" | "reembolsado";

export interface ServiceOrder {
  id: string;
  serviceId: string | null;
  title: string;
  priceCents: number;
  note: string | null;
  status: OrderStatus;
  clientId: string;
  clientName: string;
  createdAt: string;
  stagesTotal: number;
  modality: "presencial" | "distancia" | null;
  /** Horário marcado (serviços com agenda). */
  scheduledAt: string | null;
}

export const ORDER_LABEL: Record<OrderStatus, string> = {
  aguardando_pagamento: "Aguardando pagamento",
  confirmado: "Pedido confirmado",
  em_andamento: "Em andamento",
  concluido: "Concluído",
  cancelado: "Cancelado",
  expirado: "Expirado",
  reembolso_pendente: "Reembolso em andamento",
  reembolsado: "Reembolsado",
};

/** Pedido que ainda pode andar (início, conclusão ou cancelamento). */
export const isOpenOrder = (s: OrderStatus) => s === "aguardando_pagamento" || s === "confirmado" || s === "em_andamento";
export const canCancelOrder = (s: OrderStatus) => s === "aguardando_pagamento" || s === "confirmado";

const COLS = "id, service_id, title, price_cents, note, status, client_id, created_at, stages_total, modality, scheduled_at, profiles!service_orders_client_id_fkey(display_name)";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toOrder = (r: Record<string, any>): ServiceOrder => ({
  id: String(r.id),
  serviceId: r.service_id ? String(r.service_id) : null,
  title: String(r.title),
  priceCents: Number(r.price_cents),
  note: r.note ?? null,
  status: r.status,
  clientId: String(r.client_id),
  clientName: r.profiles?.display_name ? String(r.profiles.display_name) : "Cliente",
  createdAt: String(r.created_at),
  stagesTotal: Number(r.stages_total ?? 1),
  modality: r.modality === "presencial" || r.modality === "distancia" ? r.modality : null,
  scheduledAt: r.scheduled_at ? String(r.scheduled_at) : null,
});

/** Pedidos desta casa que a pessoa pode ver: a dona vê todos; um cliente vê só os próprios (regra do banco). */
export async function fetchHouseOrders(ownerId: string): Promise<ServiceOrder[]> {
  if (!supabase) return [];
  const { data: h } = await supabase.from("houses").select("id").eq("owner_id", ownerId).maybeSingle();
  if (!h) return [];
  const { data } = await supabase.from("service_orders").select(COLS).eq("house_id", h.id).order("created_at", { ascending: false }).limit(100);
  return (data ?? []).map(toOrder);
}

/** Serviços que a própria pessoa contratou, de qualquer casa. */
export async function fetchMyOrders(userId: string): Promise<(ServiceOrder & { houseName: string; houseOwnerId: string | null; paymentIds: string[] })[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from("service_orders")
    .select(`${COLS}, houses(name, owner_id), payments(id, status)`)
    .eq("client_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: Record<string, any>) => ({ ...toOrder(r), houseName: r.houses?.name ? String(r.houses.name) : "Casa", houseOwnerId: r.houses?.owner_id ? String(r.houses.owner_id) : null,
    paymentIds: (r.payments ?? []).filter((p: { status: string }) => p.status === "confirmado" || p.status === "estornado").map((p: { id: string }) => String(p.id)) }));
}

async function call(fn: string, args: Record<string, unknown>): Promise<string | null> {
  if (!supabase) return "Indisponível.";
  const { error } = await supabase.rpc(fn, args);
  return error ? error.message : null;
}

/** Devolvem null em caso de sucesso, ou a mensagem de erro em português. */
export async function createOrder(serviceId: string, note: string): Promise<{ error: string | null; id: string | null }> {
  if (!supabase) return { error: "Indisponível.", id: null };
  const { data, error } = await supabase.rpc("create_service_order", { p_service: serviceId, p_note: note });
  if (!error && data) void attributeRef("service_order", String(data));
  return error ? { error: error.message, id: null } : { error: null, id: data ? String(data) : null };
}
/** Agenda um horário (a casa precisa ter liberado o serviço para agenda). */
export async function createBooking(serviceId: string, slotIso: string, note: string): Promise<{ error: string | null; id: string | null }> {
  if (!supabase) return { error: "Indisponível.", id: null };
  const { data, error } = await supabase.rpc("create_booking", { p_service: serviceId, p_slot: slotIso, p_note: note });
  if (!error && data) void attributeRef("service_order", String(data));
  return error ? { error: error.message, id: null } : { error: null, id: data ? String(data) : null };
}
export const setOrderModality = (id: string, modality: "presencial" | "distancia") => call("set_order_modality", { p_order: id, p_modality: modality });
export const startOrder = (id: string) => call("start_service_order", { p_order: id });
export const finishOrder = (id: string) => call("finish_service_order", { p_order: id });
/** Cancela o pedido; se já estava pago, devolve o valor integral pelo Stripe. */
export async function cancelOrder(id: string): Promise<string | null> {
  const error = await call("cancel_service_order", { p_order: id });
  if (!error) await refundCancelled("pedido", id);
  return error;
}

/** Etapas já pagas por pedido (só dos pedidos que a pessoa enxerga). */
export async function fetchStageProgress(orderIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!supabase || orderIds.length === 0) return out;
  const { data } = await supabase.rpc("order_stage_progress", { p_orders: orderIds });
  for (const r of (data ?? []) as { order_id: string; paid: number }[]) out.set(String(r.order_id), Number(r.paid));
  return out;
}

/** A casa lembra o cliente da próxima etapa (no máximo uma vez por dia). */
export const remindNextStage = (id: string) => call("remind_next_stage", { p_order: id });

/** O cliente abre a cobrança da próxima etapa. Devolve o erro em português ou null. */
export const payNextStage = (id: string) => call("pay_next_stage", { p_order: id });

export function subscribeOrders(onChange: () => void): () => void {
  return subscribeLive("orders", onChange);
}
