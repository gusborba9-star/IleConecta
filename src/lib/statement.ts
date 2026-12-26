import { supabase } from "@/lib/supabase";
import { fromLedger, readStatement, type StatementRow } from "@/lib/statementCore";

/** Vendas da própria casa no período (dias de Brasília). Devolve a mensagem de erro em português se não der. */
export async function fetchStatement(from: string, to: string): Promise<StatementRow[] | string> {
  if (!supabase) return "Disponível só com conta real.";
  const { data, error } = await supabase.rpc("my_house_statement", { p_from: from, p_to: to });
  if (!error) return readStatement(data);
  if (error.code !== "PGRST202") return "Não foi possível abrir o extrato agora. Tente de novo.";
  // Antes da 0246: as linhas do livro que a casa já pode ler. Um dia de folga cobre a devolução lançada depois; o corte por dia é da venda.
  const r = await supabase.from("ledger_entries").select("payment_id, entry_type, amount_cents, note, created_at").gte("created_at", `${from}T00:00:00-03:00`).order("created_at", { ascending: true }).limit(1000);
  if (r.error) return "Não foi possível abrir o extrato agora. Tente de novo.";
  const end = new Date(`${to}T23:59:59.999-03:00`).getTime();
  return fromLedger(r.data).filter((x) => Date.parse(x.paidAt) <= end);
}

export interface Receipt { id: string; kind: "ritual" | "servico" | "mensalidade"; title: string; houseName: string; houseSlug: string | null; when: string | null; paidAt: string; cents: number; method: string; status: string }
/** Comprovante de uma compra da própria pessoa (o banco só entrega os pagamentos dela). */
export async function fetchReceipt(paymentId: string): Promise<Receipt | null> {
  if (!supabase || !/^[0-9a-f-]{36}$/i.test(paymentId)) return null;
  const { data } = await supabase.from("payments")
    .select("id, gross_cents, status, confirmed_at, created_at, payment_method, reservation_id, order_id, member_due_id, reservations(events(title, starts_at, houses(name, slug))), service_orders(title, scheduled_at, houses(name, slug))")
    .eq("id", paymentId).maybeSingle();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = data as any;
  if (!p || !["confirmado", "estornado"].includes(p.status)) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const one = (v: any) => (Array.isArray(v) ? v[0] : v) ?? null;
  const ev = one(one(p.reservations)?.events), o = one(p.service_orders), h = one(ev?.houses) ?? one(o?.houses);
  return {
    id: String(p.id), kind: p.reservation_id ? "ritual" : p.order_id ? "servico" : "mensalidade", title: String(ev?.title ?? o?.title ?? (p.reservation_id ? "Vaga em ritual" : "Mensalidade de membro")),
    houseName: h?.name ? String(h.name) : "", houseSlug: h?.slug ? String(h.slug) : null, when: ev?.starts_at ?? o?.scheduled_at ?? null, paidAt: String(p.confirmed_at ?? p.created_at), cents: Number(p.gross_cents),
    method: p.payment_method === "pix" ? "Pix" : p.payment_method === "card" ? "Cartão" : "Pagamento pela plataforma", status: String(p.status),
  };
}
