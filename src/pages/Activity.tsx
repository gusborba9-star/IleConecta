import { useConfirm } from "@/components/base/Confirm";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ORDER_LABEL, canCancelOrder, cancelOrder, fetchMyOrders, subscribeOrders, type ServiceOrder } from "@/lib/serviceOrders";
import { Button, Card } from "@/components/base";
import { useApp } from "@/contexts/AppContext";
import { goToCheckout, settleRefunds } from "@/lib/payments";
import { formatBRL, timeAgo } from "@/lib/utils";
import { CalendarHeart, HandHeart } from "lucide-react";
import { cancelSeat, fetchMyRituals, subscribeReservations, type MyRitual } from "@/lib/rituals";
import OrderVideo from "@/components/services/OrderVideo";
import { fetchOrderMeetings, type OrderMeeting } from "@/lib/video";

/** Situação da vaga em palavras de quem comprou. */
function ritualLabel(r: MyRitual): string {
  if (r.status === "confirmada") return r.finished ? "Concluído" : r.started ? "Acontecendo agora" : "Vaga confirmada";
  return ({ aguardando_pagamento: "Aguardando pagamento", expirada: "Não paga a tempo", cancelada: "Cancelada", reembolso_pendente: "Reembolso em andamento", reembolsada: "Valor devolvido" } as Record<string, string>)[r.status] ?? r.status;
}
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export default function Activity({ embedded = false }: { embedded?: boolean }) {
  const confirm = useConfirm();
  const { currentUser } = useApp();
  const nav = useNavigate();
  const [orders, setOrders] = useState<(ServiceOrder & { houseName: string; houseOwnerId: string | null; paymentIds: string[] })[]>([]);
  const [rituals, setRituals] = useState<MyRitual[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [orderVideo, setOrderVideo] = useState<Map<string, OrderMeeting[]>>(new Map());
  const uid = currentUser?.id;
  const reload = useCallback(async () => {
    if (!uid) return;
    const [o, r] = await Promise.all([fetchMyOrders(uid), fetchMyRituals(uid)]);
    setOrders(o); setRituals(r); setLoaded(true);
  }, [uid]);

  const cancelVaga = async (id: string) => {
    if (!(await confirm({ title: "Cancelar a sua vaga?", message: "Se já foi paga, o valor é devolvido integralmente.", confirmLabel: "Cancelar vaga", danger: true }))) return;
    setBusy(id);
    const error = await cancelSeat(id);
    setBusy(null);
    if (error) toast.error(error);
    else toast.success("Vaga cancelada.");
    await reload();
  };

  const cancel = async (id: string) => {
    if (!(await confirm({ title: "Cancelar o seu pedido?", message: "Se já foi pago, o valor é devolvido integralmente.", confirmLabel: "Cancelar pedido", danger: true }))) return;
    setBusy(id);
    const error = await cancelOrder(id);
    setBusy(null);
    if (error) toast.error(error);
    else toast.success("Pedido cancelado.");
    await reload();
  };

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    const load = () => void Promise.all([fetchMyOrders(uid), fetchMyRituals(uid)]).then(([o, r]) => { if (alive) { setOrders(o); setRituals(r); setLoaded(true); } });
    load();
    // Conclui no Stripe qualquer reembolso integral que tenha ficado pendente (cancelamento, vaga cheia, ritual cancelado…).
    void settleRefunds().then((n) => alive && n > 0 && load());
    const off = subscribeOrders(load), offRituals = subscribeReservations(load);
    return () => {
      alive = false;
      off();
      offRituals();
    };
  }, [uid]);
  const activeKey = orders.filter((o) => o.status === "confirmado" || o.status === "em_andamento").map((o) => o.id).join(",");
  useEffect(() => {
    if (!activeKey) return;
    let alive = true;
    void fetchOrderMeetings(activeKey.split(",")).then((m) => alive && setOrderVideo(m));
    return () => { alive = false; };
  }, [activeKey]);
  if (!currentUser) return null;

  return (
    <div className={embedded ? "space-y-4" : "space-y-4 pb-16 lg:pb-4"}>
      {!embedded && (
        <Card className="page-hero p-6">
          <h1 className="font-display font-bold text-2xl">Minha atividade</h1>
          <p className="text-sm text-muted-foreground mt-1">Tudo o que você fez na plataforma, em um só lugar.</p>
        </Card>
      )}

      {rituals.length > 0 && (
        <Card className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <CalendarHeart className="h-5 w-5 text-primary" />
            <h2 className="font-display font-bold text-lg">Meus rituais</h2>
          </div>
          <div className="divide-y divide-border">
            {rituals.map((r) => (
              <div key={r.id} className="py-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  {r.houseOwnerId ? <Link to={`/casa/${r.houseOwnerId}?aba=rituais`} className="font-semibold truncate block hover:underline">{r.title}</Link> : <div className="font-semibold truncate">{r.title}</div>}
                  {r.startsAt && <div className="text-sm">{when(r.startsAt)} (Brasília)</div>}
                  <div className="text-xs text-muted-foreground">{r.houseOwnerId ? `${r.houseName} · ` : ""}{ritualLabel(r)}</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {r.houseOwnerId && <Button size="sm" variant="outline" onClick={() => nav(`/casa/${r.houseOwnerId}?aba=rituais`)}>Ver na casa</Button>}
                    {r.paymentId && <Link to={`/comprovante/${r.paymentId}`} className="inline-flex min-h-9 items-center px-2 text-sm font-semibold text-primary hover:underline">Comprovante</Link>}
                    {r.status === "aguardando_pagamento" && <Button size="sm" onClick={() => void goToCheckout({ reservationId: r.id }).then((e) => e && toast.error(e))}>Concluir pagamento</Button>}
                    {(r.status === "confirmada" || r.status === "aguardando_pagamento") && r.startsAt && !r.started && new Date(r.startsAt).getTime() > Date.now() && (
                      <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => void cancelVaga(r.id)}>{busy === r.id ? "Cancelando…" : "Cancelar vaga"}</Button>
                    )}
                  </div>
                </div>
                {r.paidCents !== null && <div className="font-display font-bold">{formatBRL(r.paidCents / 100)}</div>}
              </div>
            ))}
          </div>
        </Card>
      )}

      {orders.length > 0 && (
        <Card className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <HandHeart className="h-5 w-5 text-primary" />
            <h2 className="font-display font-bold text-lg">Meus pedidos</h2>
          </div>
          <div className="divide-y divide-border">
            {orders.map((o) => (
              <div key={o.id} className="py-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  {o.houseOwnerId ? (
                    <Link to={`/casa/${o.houseOwnerId}`} className="font-semibold truncate block hover:underline">{o.title}</Link>
                  ) : (
                    <div className="font-semibold truncate">{o.title}</div>
                  )}
                  <div className="text-xs text-muted-foreground">{o.houseName} · {ORDER_LABEL[o.status]} · {timeAgo(o.createdAt)}</div>
                  {o.status === "reembolsado" && <div className="text-xs text-forest mt-0.5">Valor devolvido integralmente.</div>}
                  {(o.status === "confirmado" || o.status === "em_andamento") && <OrderVideo orderId={o.id} meetings={orderVideo.get(o.id) ?? []} />}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {o.houseOwnerId && <Button size="sm" variant="outline" onClick={() => nav(`/casa/${o.houseOwnerId}`)}>Ver na casa</Button>}
                    {o.paymentIds.map((p, i) => <Link key={p} to={`/comprovante/${p}`} className="inline-flex min-h-9 items-center px-2 text-sm font-semibold text-primary hover:underline">Comprovante{o.paymentIds.length > 1 ? ` ${i + 1}` : ""}</Link>)}
                    {o.status === "aguardando_pagamento" && (
                      <Button size="sm" disabled={busy === o.id} onClick={() => void goToCheckout({ orderId: o.id }).then((e) => e && toast.error(e))}>Concluir pagamento</Button>
                    )}
                    {canCancelOrder(o.status) && (
                      <Button size="sm" variant="outline" disabled={busy === o.id} onClick={() => void cancel(o.id)}>
                        {busy === o.id ? "Cancelando…" : "Cancelar pedido"}
                      </Button>
                    )}
                  </div>
                </div>
                <div className="font-display font-bold">{formatBRL(o.priceCents / 100)}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {loaded && orders.length === 0 && rituals.length === 0 && (
        <Card className="p-6 text-center">
          <HandHeart className="mx-auto h-8 w-8 text-gold-ink" aria-hidden />
          <h2 className="mt-2 font-display font-bold text-lg">Nada por aqui ainda</h2>
          <p className="mt-1 text-sm text-muted-foreground">Os serviços e rituais que você pedir aparecem aqui, com o andamento de cada um.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Link to="/descobrir"><Button size="sm" variant="outline">Conhecer as casas</Button></Link>
            <Link to="/rituais"><Button size="sm" variant="outline">Ver os rituais</Button></Link>
          </div>
        </Card>
      )}
    </div>
  );
}
