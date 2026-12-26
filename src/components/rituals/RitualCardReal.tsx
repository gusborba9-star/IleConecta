import { goToCheckout } from "@/lib/payments";
import { toast } from "sonner";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarClock, Clock, MapPin, Sparkles, Users, Video } from "lucide-react";
import { Badge, Button, Card, Progress } from "@/components/base";
import OfferCard from "@/components/OfferCard";
import { cardHint, dateTile } from "@/lib/cardsCore";
import RitualRecords from "@/components/rituals/RitualRecords";
import { REFUND_LABEL, type RefundRequest } from "@/lib/refunds";
import RitualVideoRoom from "@/components/rituals/RitualVideoRoom";
import { fetchStreamUrl, type MyReservation, type RealRitual } from "@/lib/rituals";
import { bookingOpen, grossCents, modeLabel, seatsLeft, seatsState } from "@/lib/ritualsCore";
import { formatCents } from "@/lib/servicesCore";

interface Props {
  ritual: RealRitual;
  isOwn: boolean;
  mine?: MyReservation;
  onReserve: () => void;
  onReport?: () => void;
  waiting?: boolean;
  waitCount?: number;
  onToggleWait?: () => void;
  onCancelMine: () => void;
  refund?: RefundRequest;
  canRefund?: boolean;
  onRefund?: () => void;
  onWithdrawRefund?: (id: string) => void;
  onChat: () => void;
  /** Pagamento pela plataforma ligado para a casa (decide o texto do card). */
  payOn?: boolean;
  /** Quem atende no "Conversar" agora (casa online, assistente ou casa ao voltar). */
  chatStatus?: string;
  onEdit: () => void;
  onAttendees: () => void;
  onPublish: () => void;
  onUnpublish: () => void;
  onStart: () => void;
  onFinish: () => void;
  onCancelRitual: () => void;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

const STATUS_LABEL = { rascunho: "Rascunho", publicado: "Publicado", encerrado: "Encerrado", cancelado: "Cancelado" } as const;

export default function RitualCardReal({ ritual: r, isOwn, mine, onReserve, onReport, waiting, waitCount, onToggleWait, onCancelMine, refund, canRefund, onRefund, onWithdrawRefund, onChat, payOn = false, chatStatus = "", onEdit, onAttendees, onPublish, onUnpublish, onStart, onFinish, onCancelRitual }: Props) {
  const nav = useNavigate();
  const left = seatsLeft(r.seatsTotal, r.taken);
  const state = seatsState(r.seatsTotal, r.taken);
  const pct = r.seatsTotal ? Math.round((r.taken / r.seatsTotal) * 100) : 0;
  const live = r.startedAt !== null && r.status === "publicado";
  const [stream, setStream] = useState<string | null>(null);
  const canSeeStream = (isOwn || Boolean(mine)) && (r.mode === "distancia" || r.mode === "hibrido");

  useEffect(() => {
    if (!canSeeStream) return setStream(null);
    let alive = true;
    void fetchStreamUrl(r.id).then((u) => alive && setStream(u));
    return () => {
      alive = false;
    };
  }, [r.id, canSeeStream]);

  const open = r.status === "publicado" && !live && bookingOpen(r.startsAt);

  // Cliente sem vaga: card premium com descrição, informações, botão Participar e Conversar.
  if (!isOwn && !mine) {
    const tile = dateTile(r.startsAt);
    const full = state === "esgotado";
    return (
      <OfferCard
        segment="ritual"
        typeLabel="Ritual coletivo"
        typeIcon={Sparkles}
        chip={full ? { text: "Esgotado" } : live ? { text: "Em andamento" } : state === "ultimas" ? { text: "Últimas vagas" } : undefined}
        title={r.title}
        description={r.description}
        dateTile={{ month: tile.month, day: tile.day }}
        info={[
          { icon: Clock, text: tile.when },
          { icon: r.mode === "distancia" ? Video : MapPin, text: modeLabel(r.mode) },
          { icon: Users, text: full ? "Vagas esgotadas" : `Restam ${left} ${left === 1 ? "vaga" : "vagas"}` },
        ]}
        price={formatCents(r.priceCents)}
        priceNote="por pessoa"
        primary={open && !full ? { label: "Reservar vaga", onClick: onReserve } : open && full && onToggleWait ? { label: waiting ? "Sair da fila de espera" : "Entrar na fila de espera", onClick: onToggleWait } : undefined}
        hint={open ? (full ? "Entre na fila de espera e avisamos se abrir uma vaga." : cardHint("ritual", payOn)) : undefined}
        report={onReport}
        chat={{ onClick: onChat, status: chatStatus }}
      />
    );
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap gap-4 items-start">
        <div className="flex-1 min-w-[220px]">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display font-bold text-xl">{r.title}</h3>
            <Badge tone="gold">{modeLabel(r.mode)}</Badge>
            {isOwn && <Badge tone="muted">{STATUS_LABEL[r.status]}</Badge>}
            {live && <Badge tone="primary">Em andamento</Badge>}
            {mine && !isOwn && <Badge tone="primary">Você tem vaga</Badge>}
          </div>
          <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1"><CalendarClock className="h-4 w-4" /> {when(r.startsAt)} (Brasília)</p>
          {r.description && <p className="text-sm text-muted-foreground mt-2 whitespace-pre-line">{r.description}</p>}
          <RitualVideoRoom eventId={r.id} houseId={r.houseId} isOwn={isOwn} mine={Boolean(mine) && mine?.status === "confirmada"} active={r.status === "publicado" && (r.mode === "distancia" || r.mode === "hibrido")} />
          {stream && (
            <a href={stream} target="_blank" rel="noopener noreferrer" className="inline-block mt-3 text-sm font-semibold text-primary underline">
              {live ? "Entrar na transmissão agora" : "Link da transmissão"}
            </a>
          )}
        </div>
        <div className="text-right">
          <div className="font-display font-bold text-2xl">{formatCents(r.priceCents)}</div>
          <div className="text-xs text-muted-foreground">por vaga</div>
        </div>
      </div>

      <div className="mt-4" aria-live="polite">
        <div className="flex items-center justify-between text-sm mb-1">
          <span className="flex items-center gap-1 font-medium"><Users className="h-4 w-4" /> {r.taken} de {r.seatsTotal} vagas</span>
          <span className={state === "esgotado" ? "font-semibold text-[hsl(var(--danger))]" : state === "ultimas" ? "font-semibold text-primary" : "text-muted-foreground"}>
            {state === "esgotado" ? "Esgotado" : state === "ultimas" ? (left === 1 ? "Última vaga" : `Últimas ${left} vagas`) : `${left} disponíveis`}
          </span>
        </div>
        <Progress value={pct} tone={state === "abertas" ? "forest" : "primary"} />
        {isOwn && <p className="text-xs text-muted-foreground mt-2">Valor das vagas reservadas: <strong>{formatCents(grossCents(r.priceCents, r.taken))}</strong>{payOn ? "." : " (combinado direto com os participantes)."}</p>}
        {isOwn && (waitCount ?? 0) > 0 && <p className="text-xs mt-1"><Badge tone="gold">Fila de espera: {waitCount}</Badge></p>}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {isOwn ? (
          <>
            <Button size="sm" variant="outline" onClick={onAttendees}>Participantes ({r.taken})</Button>
            <Button size="sm" variant="outline" onClick={onEdit}>Editar</Button>
            {r.status === "publicado" && !live && <Button size="sm" variant="outline" onClick={() => nav(`/impulsionar?item=event:${r.id}`)}>Impulsionar</Button>}
            {r.status === "rascunho" && <Button size="sm" onClick={onPublish}>Publicar</Button>}
            {r.status === "publicado" && !live && <Button size="sm" onClick={onStart}>Iniciar ritual</Button>}
            {r.status === "publicado" && live && <Button size="sm" onClick={onFinish}>Concluir ritual</Button>}
            {r.status === "publicado" && !live && <Button size="sm" variant="ghost" onClick={onUnpublish}>Voltar a rascunho</Button>}
            {(r.status === "rascunho" || r.status === "publicado") && <Button size="sm" variant="ghost" onClick={onCancelRitual}>Cancelar ritual</Button>}
          </>
        ) : mine ? (
          <>
            {mine.status === "aguardando_pagamento" && <Button size="sm" onClick={() => void goToCheckout({ reservationId: mine.id }).then((e) => e && toast.error(e))}>Concluir pagamento</Button>}
            {open && <Button size="sm" variant="outline" onClick={onCancelMine}>Cancelar minha vaga</Button>}
            {refund && <Badge tone="gold">{REFUND_LABEL[refund.status]}</Badge>}
            {canRefund && onRefund && <Button size="sm" variant="outline" onClick={onRefund}>Relatar problema com a entrega</Button>}
            {refund?.status === "pendente" && onWithdrawRefund && <Button size="sm" variant="ghost" onClick={() => onWithdrawRefund(refund.id)}>Retirar relato</Button>}
          </>
        ) : (
          <>
            {open && state !== "esgotado" && <Button size="sm" onClick={onReserve}>Reservar vaga</Button>}
            {open && state === "esgotado" && onToggleWait && (
              <Button size="sm" variant={waiting ? "outline" : "primary"} onClick={onToggleWait}>{waiting ? "Sair da fila de espera" : "Entrar na fila de espera"}</Button>
            )}
            <Button size="sm" variant="outline" onClick={onChat}>Conversar com a casa</Button>
          </>
        )}
      </div>
      {(isOwn || mine?.status === "confirmada") && r.startedAt !== null && (
        <RitualRecords eventId={r.id} isOwn={isOwn} started closedForNew={false} />
      )}
    </Card>
  );
}
