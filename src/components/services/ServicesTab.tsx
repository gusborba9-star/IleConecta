import { useConfirm, type ConfirmOptions } from "@/components/base/Confirm";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Clock, Dices, Flame, Layers, Leaf, Lock, MapPin, Plus, Video, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { toastSaveError } from "@/lib/planGuard";
import { Badge, Button, Card } from "@/components/base";
import ServiceForm from "@/components/services/ServiceForm";
import ContractModal from "@/components/services/ContractModal";
import OfferCard, { type OfferInfo } from "@/components/OfferCard";
import { useTermsRenewal } from "@/hooks/useTermsRenewal";
import { useChatStatus } from "@/hooks/useChatStatus";
import { paymentsEnabledFor } from "@/lib/consents";
import { cardHint, primaryLabel, serviceSegment, slotChipLabel } from "@/lib/cardsCore";
import { fetchSlots } from "@/lib/agenda";
import { formatSlot } from "@/lib/agendaCore";
import ReportContent from "@/components/moderation/ReportContent";
import type { ContentTarget } from "@/lib/contentReports";
import RefundModal from "@/components/refunds/RefundModal";
import { fetchMyPaidSources, fetchMyRefunds, isOpenRefund, REFUND_LABEL, withdrawRefund, type RefundRequest } from "@/lib/refunds";
import { createService, deleteService, fetchServices, updateService, type Service } from "@/lib/services";
import {
  ORDER_LABEL, canCancelOrder, cancelOrder, fetchHouseOrders, fetchStageProgress, finishOrder, isOpenOrder, payNextStage, remindNextStage, startOrder, subscribeOrders, type ServiceOrder,
} from "@/lib/serviceOrders";
import OrderVideo from "@/components/services/OrderVideo";
import { fetchOrderMeetings, houseVideoReady, type OrderMeeting } from "@/lib/video";
import { houseIdOf } from "@/lib/campaigns";
import { useApp } from "@/contexts/AppContext";
import { goToCheckout } from "@/lib/payments";
import { fetchReviewable } from "@/lib/reviews";
import { stagePlan } from "@/lib/paymentsCore";
import { deliveryLabel, formatCents, groupServices, kindLabel, SERVICE_KINDS, type ServiceValue } from "@/lib/servicesCore";

interface Props {
  /** Id do dono da casa (o mesmo id usado na rota /casa/:id). */
  ownerId: string;
  isOwn: boolean;
  startNew?: boolean;
  /** Tela Pedidos da casa: mostra só os pedidos recebidos (sem a lista de serviços, agenda e botão de novo serviço). */
  ordersOnly?: boolean;
  /** Com `ordersOnly`: quais pedidos listar. */
  ordersView?: "andamento" | "historico";
  /** Com `ordersOnly`: avisa a tela quantos pedidos há em cada aba. */
  onCounts?: (c: { andamento: number; historico: number }) => void;
  /** Quando a casa tem assistente, leva o cliente até ela. */
  onAskAssistant?: () => void;
  /** Com as avaliações ligadas: leva o cliente à avaliação daquele pedido. */
  onReview?: (orderId: string) => void;
}

const SEGMENT_ICON: Record<"jogo" | "servico" | "trabalho", LucideIcon> = { jogo: Dices, servico: Leaf, trabalho: Flame };
const DELIVERY_INFO: Record<string, OfferInfo> = {
  presencial: { icon: MapPin, text: "Presencial" },
  transmissao: { icon: Video, text: "Transmissão por vídeo" },
  hibrido: { icon: Video, text: "Presencial ou à distância" },
  sigilo: { icon: Lock, text: "Realizado com sigilo" },
};

/** Abre o chat da casa já citando o serviço (a mensagem vem escrita; a pessoa pode ajustar antes de enviar). */
function askTimePath(ownerId: string | undefined, s: { id: string; title: string }): string {
  return `/mensagens/${ownerId}?servico=${encodeURIComponent(s.id)}&t=${encodeURIComponent(s.title.slice(0, 80))}`;
}

export default function ServicesTab({ ownerId, isOwn, startNew, onReview, ordersOnly = false, ordersView = "andamento", onCounts }: Props) {
  const confirm = useConfirm();
  const ask = (o: ConfirmOptions, fn: () => unknown) => void confirm(o).then((ok) => { if (ok) void fn(); });
  const nav = useNavigate();
  const [items, setItems] = useState<Service[] | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Service | null>(null);
  const [orders, setOrders] = useState<ServiceOrder[]>([]);
  const [contracting, setContracting] = useState<Service | null>(null);
  const [reporting, setReporting] = useState<ContentTarget | null>(null);
  const [refunding, setRefunding] = useState<{ kind: "pedido"; id: string; title: string } | null>(null);
  const [paid, setPaid] = useState<Set<string>>(new Set());
  const [stageDone, setStageDone] = useState<Map<string, number>>(new Map());
  const [refunds, setRefunds] = useState<RefundRequest[]>([]);
  const [reviewable, setReviewable] = useState<Set<string>>(new Set());
  const wantsReview = Boolean(onReview);
  const { currentUser } = useApp();
  const renewal = useTermsRenewal(currentUser?.id, "termos_casa", "Para publicar uma nova oferta paga, aceite a versão vigente dos Termos da Casa.");
  const chatStatus = useChatStatus(ownerId, !isOwn);
  const [payOn, setPayOn] = useState(false);
  const [videoOn, setVideoOn] = useState(false);
  const [orderVideo, setOrderVideo] = useState<Map<string, OrderMeeting[]>>(new Map());
  const [slotsBy, setSlotsBy] = useState<Record<string, string[]>>({});
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [contractSlot, setContractSlot] = useState("");
  // consulta por vídeo dentro do pedido (só a casa dona, na tela de pedidos)
  useEffect(() => {
    if (!isOwn || !ordersOnly) return;
    let alive = true;
    void houseIdOf(ownerId).then((id) => (id ? houseVideoReady(id) : false)).then((ok) => alive && setVideoOn(ok));
    return () => { alive = false; };
  }, [isOwn, ordersOnly, ownerId]);
  const orderKey = orders.filter((o) => o.status === "confirmado" || o.status === "em_andamento").map((o) => o.id).join(",");
  useEffect(() => {
    if (!isOwn || !ordersOnly || !orderKey) return;
    let alive = true;
    void fetchOrderMeetings(orderKey.split(",")).then((m) => alive && setOrderVideo(m));
    return () => { alive = false; };
  }, [isOwn, ordersOnly, orderKey]);
  useEffect(() => {
    let alive = true;
    void paymentsEnabledFor(ownerId).then((v) => alive && setPayOn(v));
    return () => {
      alive = false;
    };
  }, [ownerId]);

  const load = useCallback(async () => {
    setItems(await fetchServices(ownerId));
    const os = await fetchHouseOrders(ownerId);
    setOrders(os);
    setStageDone(await fetchStageProgress(os.filter((o) => o.stagesTotal > 1).map((o) => o.id)));
    if (!isOwn && currentUser?.id) {
      setPaid(await fetchMyPaidSources());
      setRefunds(await fetchMyRefunds(currentUser.id));
      if (wantsReview) setReviewable(new Set((await fetchReviewable()).filter((r) => r.kind === "servico").map((r) => r.ref)));
    }
  }, [ownerId, isOwn, currentUser?.id, wantsReview]);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    void load();
    // Pedidos ao vivo: assinatura em tempo real + atualização periódica de segurança.
    const stop = subscribeOrders(() => void loadRef.current());
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadRef.current();
    }, 20000);
    return () => {
      stop();
      window.clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    if (isOwn || !items) return;
    let alive = true;
    for (const sv of items.filter((x) => x.bookable && x.active)) {
      void fetchSlots(sv.id, 14).then((r) => alive && setSlotsBy((m) => ({ ...m, [sv.id]: r.slice(0, 3) })));
    }
    return () => {
      alive = false;
    };
  }, [items, isOwn]);

  const andamento = orders.filter((o) => isOpenOrder(o.status));
  const historico = orders.filter((o) => !isOpenOrder(o.status));
  useEffect(() => { onCounts?.({ andamento: andamento.length, historico: historico.length }); }, [andamento.length, historico.length, onCounts]);

  const orderAct = async (fn: () => Promise<string | null>, okMsg: string) => {
    const error = await fn();
    if (error) toast.error(error);
    else {
      toast.success(okMsg);
      await load();
    }
  };
  const payStage = async (orderId: string) => {
    const error = await payNextStage(orderId);
    if (error) return void toast.error(error);
    const payError = await goToCheckout({ orderId });
    if (payError) toast.error(payError);
  };
  const stageOpen = (o: ServiceOrder) =>
    o.stagesTotal > 1 && ["confirmado", "em_andamento", "concluido"].includes(o.status) && (stageDone.get(o.id) ?? 0) < o.stagesTotal;
  const showMine = (o: ServiceOrder) =>
    o.clientId === currentUser?.id &&
    (["aguardando_pagamento", "em_andamento", "concluido", "reembolso_pendente", "reembolsado"].includes(o.status) || (o.status === "confirmado" && o.stagesTotal > 1));
  const myOpenOrder = (serviceId: string) => orders.find((o) => o.serviceId === serviceId && o.clientId === currentUser?.id && isOpenOrder(o.status));
  useEffect(() => {
    if (startNew && isOwn) {
      setEditing(null);
      setFormOpen(true);
    }
  }, [startNew, isOwn]);

  const openNew = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const save = async (value: ServiceValue) => {
    // Nova venda (oferta paga): pede o aceite da versão vigente dos Termos da Casa se o da casa estiver numa versão antiga.
    if (value.price_cents > 0 && !(await renewal.ensure())) return false;
    const ok = editing ? await updateService(editing.id, value) : Boolean(await createService(ownerId, value));
    if (ok) {
      toast.success(editing ? "Serviço atualizado." : "Serviço adicionado.");
      await load();
    }
    return ok;
  };

  const toggle = async (s: Service) => {
    if (await updateService(s.id, { active: !s.active })) await load();
    else toastSaveError("Não foi possível alterar.");
  };

  const remove = async (s: Service) => {
    if (!(await confirm({ title: `Excluir “${s.title}”?`, message: "Essa ação não pode ser desfeita.", confirmLabel: "Excluir", danger: true }))) return;
    if (await deleteService(s.id)) {
      toast.success("Serviço excluído.");
      await load();
    } else toast.error("Não foi possível excluir.");
  };

  if (items === null) return <Card className="p-8 text-center text-muted-foreground">{ordersOnly ? "Carregando pedidos…" : "Carregando serviços…"}</Card>;

  return (
    <div className="space-y-3">
      {renewal.modal}
      {isOwn && !ordersOnly && (
        <div className="flex justify-end">
          <Button onClick={openNew}><Plus className="h-4 w-4" /> Novo serviço</Button>
        </div>
      )}

      {isOwn && !ordersOnly && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground"><strong className="text-foreground">Agenda de atendimento.</strong> Os horários livres e bloqueios ficam na tela Agenda.</p>
          <Button variant="outline" onClick={() => nav("/agenda")}>Abrir a Agenda</Button>
        </Card>
      )}

      {isOwn && !ordersOnly && andamento.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-sm"><strong>{andamento.length}</strong> {andamento.length === 1 ? "pedido em andamento" : "pedidos em andamento"}.</p>
          <Button size="sm" variant="outline" onClick={() => nav("/pedidos")}>Ver em Pedidos</Button>
        </Card>
      )}

      {isOwn && ordersOnly && (ordersView === "andamento" ? andamento : historico).length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">{ordersView === "andamento" ? "Nenhum pedido em andamento. Quando alguém contratar um serviço, ele aparece aqui." : "Ainda não há pedidos concluídos ou cancelados."}</Card>
      )}

      {isOwn && ordersOnly && (ordersView === "andamento" ? andamento : historico).length > 0 && (
        <Card className="p-5">
          <h3 className="font-display font-bold text-lg mb-3">{ordersView === "andamento" ? "Em andamento" : "Histórico"}</h3>
          <div className="space-y-3">
            {(ordersView === "andamento" ? andamento : historico).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((o) => (
              <div key={o.id} className="flex flex-wrap items-start gap-3 justify-between border-b border-border/60 pb-3 last:border-0 last:pb-0">
                <div className="min-w-[200px] flex-1">
                  <div className="font-semibold">{o.title} <span className="font-normal text-muted-foreground">· {o.clientName}</span></div>
                  {o.scheduledAt && <p className="text-sm mt-1"><span className="text-muted-foreground">Horário: </span><strong>{formatSlot(o.scheduledAt)}</strong></p>}
                  {o.modality && <p className="text-sm mt-1"><span className="text-muted-foreground">Modalidade: </span>{o.modality === "presencial" ? "Presencial" : "À distância"}</p>}
                  {o.note && <p className="text-sm text-muted-foreground mt-1 whitespace-pre-line">{o.note}</p>}
                  {(o.status === "confirmado" || o.status === "em_andamento") && <OrderVideo orderId={o.id} meetings={orderVideo.get(o.id) ?? []} schedulable={videoOn} />}
                  <div className="mt-1 flex items-center gap-2"><Badge tone={o.status === "concluido" ? "forest" : isOpenOrder(o.status) ? "primary" : "muted"}>{ORDER_LABEL[o.status]}</Badge><span className="text-xs text-muted-foreground">{formatCents(o.priceCents)}</span>{o.stagesTotal > 1 && <Badge tone="gold">Etapas pagas: {stageDone.get(o.id) ?? 0}/{o.stagesTotal}</Badge>}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {stageOpen(o) && <Button size="sm" variant="outline" onClick={() => void orderAct(() => remindNextStage(o.id), "O cliente foi lembrado da próxima etapa.")}>Lembrar próxima etapa</Button>}
                  {o.status === "confirmado" && <Button size="sm" onClick={() => ask({ title: "Iniciar o trabalho agora?", message: "O cliente será avisado.", confirmLabel: "Iniciar" }, () => orderAct(() => startOrder(o.id), "Trabalho iniciado. O cliente foi avisado."))}>Iniciar</Button>}
                  {o.status === "em_andamento" && <Button size="sm" onClick={() => ask({ title: "Concluir o trabalho?", message: "O cliente será avisado.", confirmLabel: "Concluir" }, () => orderAct(() => finishOrder(o.id), "Trabalho concluído. O cliente foi avisado."))}>Concluir</Button>}
                  {canCancelOrder(o.status) && <Button size="sm" variant="ghost" onClick={() => ask({ title: "Cancelar este pedido?", message: "O cliente será avisado. Se ele já pagou, recebe o valor de volta por inteiro.", confirmLabel: "Cancelar pedido", danger: true }, () => orderAct(() => cancelOrder(o.id), "Pedido cancelado."))}>Cancelar</Button>}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {!isOwn && orders.some(showMine) && (
        <Card className="p-5">
          <h3 className="font-display font-bold text-lg mb-3">Meus pedidos</h3>
          <div className="space-y-3">
            {orders.filter(showMine).map((o) => {
              const refund = refunds.find((r) => r.orderId === o.id);
              const canAsk = paid.has(o.id) && (o.status === "em_andamento" || o.status === "concluido") && !(refund && isOpenRefund(refund.status));
              return (
                <div key={o.id} className="flex flex-wrap items-start gap-3 justify-between border-b border-border/60 pb-3 last:border-0 last:pb-0">
                  <div className="min-w-[200px] flex-1">
                    <div className="font-semibold">{o.title}</div>
                    {o.scheduledAt && <p className="text-sm">Horário: <strong>{formatSlot(o.scheduledAt)}</strong></p>}
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge tone={o.status === "concluido" ? "forest" : "primary"}>{ORDER_LABEL[o.status]}</Badge>
                      {refund && !(refund.status === "reembolsado" && o.status === "reembolsado") && <Badge tone="gold">{REFUND_LABEL[refund.status]}</Badge>}
                      <span className="text-xs text-muted-foreground">{formatCents(o.priceCents)}</span>
                      {o.stagesTotal > 1 && <Badge tone="gold">Etapas pagas: {stageDone.get(o.id) ?? 0}/{o.stagesTotal}</Badge>}
                    </div>
                    {refund?.status === "recusado" && refund.decisionNote && <p className="text-xs text-muted-foreground mt-1">{refund.decisionNote}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {o.status === "aguardando_pagamento" && <Button size="sm" onClick={() => void goToCheckout({ orderId: o.id }).then((e) => e && toast.error(e))}>Concluir pagamento</Button>}
                    {stageOpen(o) && <Button size="sm" onClick={() => void payStage(o.id)}>Pagar próxima etapa</Button>}
                    {onReview && o.status === "concluido" && reviewable.has(o.id) && <Button size="sm" onClick={() => onReview(o.id)}>Avaliar</Button>}
                    {canAsk && <Button size="sm" variant="outline" onClick={() => setRefunding({ kind: "pedido", id: o.id, title: o.title })}>Relatar problema com a entrega</Button>}
                    {refund?.status === "pendente" && <Button size="sm" variant="ghost" onClick={() => ask({ title: "Retirar o relato?", confirmLabel: "Retirar" }, () => orderAct(() => withdrawRefund(refund.id), "Pedido retirado."))}>Retirar relato</Button>}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {!ordersOnly && items.length === 0 && (
        <Card className="p-8 text-center">
          <div className="font-display text-xl mb-1">{isOwn ? "Cadastre o primeiro serviço" : "Esta casa ainda não cadastrou serviços"}</div>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            {isOwn
              ? `Quem visita a sua página vê os serviços com valor e forma de atendimento: ${SERVICE_KINDS.map((k) => k.label.toLowerCase()).join(", ")}.`
              : "Você pode conversar com a casa para saber como ela atende."}
          </p>
          {isOwn && <Button className="mt-4" onClick={openNew}><Plus className="h-4 w-4" /> Novo serviço</Button>}
        </Card>
      )}

      {(ordersOnly ? [] : isOwn ? groupServices(items) : [{ key: "todos", title: "", items }]).map((group, gi, groups) => (
      <Fragment key={group.key}>
      {isOwn && groups.length > 1 && <h2 className={`font-display font-bold text-lg ${gi > 0 ? "pt-3" : ""}`}>{group.title} <span className="text-sm font-normal text-muted-foreground">({group.items.length})</span></h2>}
      {group.items.map((s) => {
        if (!isOwn && s.active && !myOpenOrder(s.id)) {
          const segment = serviceSegment(s);
          const noButton = s.delivery === "presencial" && !s.bookable;
          const slots = (slotsBy[s.id] ?? []).map((iso) => ({ iso, label: slotChipLabel(iso) }));
          const delivery = DELIVERY_INFO[s.delivery] ?? DELIVERY_INFO.presencial;
          const info: OfferInfo[] = segment === "jogo"
            ? [{ icon: Clock, text: `Sessão de ${s.durationMin} minutos` }, delivery]
            : segment === "trabalho" && s.stages > 1
            ? [{ icon: Layers, text: `Em até ${s.stages} etapas de pagamento` }, { icon: Clock, text: "Aviso no início e no fim de cada etapa" }]
            : [delivery, { icon: Clock, text: s.delivery === "presencial" ? "Você comparece no horário combinado" : "A casa inicia e conclui; você é avisado" }];
          const chip = segment === "jogo" ? { text: "Com agenda" } : s.delivery === "sigilo" ? { text: "Sigilo", icon: Lock } : { text: deliveryLabel(s.delivery) };
          return (
            <OfferCard
              key={s.id}
              segment={segment}
              typeLabel={kindLabel(s.kind, s.customKind)}
              typeIcon={SEGMENT_ICON[segment === "ritual" ? "servico" : segment]}
              chip={chip}
              title={s.title}
              description={s.description}
              info={info}
              report={() => setReporting({ table: "services", id: s.id, excerpt: `${s.title}: ${s.description ?? ""}`, path: `/casa/${ownerId}?aba=servicos`, author: ownerId })}
              slots={segment === "jogo" ? slots : undefined}
              selectedSlot={picked[s.id]}
              onPickSlot={(iso) => setPicked((m) => ({ ...m, [s.id]: iso }))}
              price={formatCents(s.priceCents)}
              priceNote={segment === "jogo" ? "por sessão" : s.stages > 1 ? `Em ${s.stages} etapas` : "à vista"}
              primary={noButton ? undefined : { label: primaryLabel(segment, picked[s.id]), onClick: () => { setContractSlot(picked[s.id] ?? ""); setContracting(s); } }}
              hint={cardHint(segment, payOn, noButton)}
              chat={{ onClick: () => nav(askTimePath(ownerId, s)), status: chatStatus, label: s.delivery === "presencial" || s.bookable ? "Pedir horário à casa" : "Conversar com a casa" }}
            />
          );
        }
        return (
        <Card key={s.id} className={`p-5 ${s.active ? "" : "opacity-70"}`}>
          <div className="flex flex-wrap gap-4 items-start">
            <div className="flex-1 min-w-[220px]">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display font-bold text-xl">{s.title}</h3>
                <Badge tone="gold">{kindLabel(s.kind, s.customKind)}</Badge>
                <Badge tone="muted">{deliveryLabel(s.delivery)}</Badge>
                {s.bookable && <Badge tone="primary">Com agenda · {s.durationMin} min</Badge>}
                {!s.listed && <Badge tone="muted">Privado · só a assistente vende</Badge>}
                {!s.active && <Badge tone="muted">Pausado</Badge>}
              </div>
              {s.description && <p className="text-sm text-muted-foreground mt-2 whitespace-pre-line">{s.description}</p>}
              {isOwn && s.active && !s.description?.trim() && <p className="text-xs mt-2 rounded-xl bg-gold/15 px-3 py-2 text-foreground">Sem descrição: a assistente só consegue dizer o nome e o valor. Edite o serviço e escreva o que a pessoa recebe, para ela apresentar e vender melhor.</p>}
              <p className="text-xs text-muted-foreground mt-2">
                {s.bookable
                  ? "Escolha um horário livre da agenda da casa e pague pela plataforma para confirmar."
                  : s.delivery === "presencial"
                  ? "Atendimento presencial: combine e pague direto com a casa."
                  : s.delivery === "hibrido"
                  ? "Presencial ou à distância: você escolhe ao contratar pela plataforma."
                  : "Contrate pela plataforma: a casa inicia e conclui o trabalho e você é avisado em cada etapa."}
              </p>
              {!isOwn && myOpenOrder(s.id) && (
                <div className="mt-2"><Badge tone="primary">Seu pedido: {ORDER_LABEL[myOpenOrder(s.id)!.status]}</Badge></div>
              )}
            </div>
            <div className="text-right">
              <div className="font-display font-bold text-2xl">{formatCents(s.priceCents)}</div>
              {s.stages > 1 && <div className="text-xs text-muted-foreground">Em {s.stages} etapas: {stagePlan(s.priceCents, s.stages).map((v) => formatCents(v)).join(" + ")}</div>}
              <div className="mt-2 flex flex-wrap justify-end gap-2">
                {isOwn ? (
                  <>
                    <Button size="sm" variant="outline" onClick={() => { setEditing(s); setFormOpen(true); }}>Editar</Button>
                    {s.active && s.listed && <Button size="sm" variant="outline" onClick={() => nav(`/impulsionar?item=service:${s.id}`)}>Impulsionar</Button>}
                    <Button size="sm" variant="outline" onClick={() => toggle(s)}>{s.active ? "Pausar" : "Ativar"}</Button>
                    <Button size="sm" variant="ghost" onClick={() => remove(s)}>Excluir</Button>
                  </>
                ) : (
                  <>
                    {s.active && (s.delivery !== "presencial" || s.bookable) && !myOpenOrder(s.id) && <Button size="sm" onClick={() => setContracting(s)}>{s.bookable ? "Agendar horário" : "Contratar"}</Button>}
                    {myOpenOrder(s.id)?.status === "aguardando_pagamento" && <Button size="sm" onClick={() => void goToCheckout({ orderId: myOpenOrder(s.id)!.id }).then((e) => e && toast.error(e))}>Concluir pagamento</Button>}
                    {myOpenOrder(s.id) && canCancelOrder(myOpenOrder(s.id)!.status) && (
                      <Button size="sm" variant="outline" onClick={() => ask({ title: "Cancelar o seu pedido?", message: "Se já foi pago, o valor é devolvido integralmente enquanto a casa não iniciar o trabalho.", confirmLabel: "Cancelar pedido", danger: true }, () => orderAct(() => cancelOrder(myOpenOrder(s.id)!.id), "Pedido cancelado."))}>Cancelar pedido</Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => nav(askTimePath(ownerId, s))}>{s.delivery === "presencial" || s.bookable ? "Pedir horário à casa" : "Conversar com a casa"}</Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </Card>
        );
      })}
      </Fragment>
      ))}

      <ReportContent target={reporting} onClose={() => setReporting(null)} />
      <RefundModal target={refunding} onClose={() => setRefunding(null)} onDone={() => void load()} />
      <ContractModal service={contracting} initialSlot={contractSlot} onClose={() => setContracting(null)} onDone={() => void load()} />
      {isOwn && !ordersOnly && <ServiceForm open={formOpen} onClose={() => setFormOpen(false)} initial={editing} onSubmit={save} ownerId={ownerId} />}
    </div>
  );
}
