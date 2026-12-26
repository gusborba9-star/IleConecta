import { focusRow } from "@/lib/focusCore.js";
import { useConfirm, type ConfirmOptions } from "@/components/base/Confirm";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card, Textarea } from "@/components/base";
import { usePlatformConfig } from "@/contexts/PlatformConfigContext";
import CaseContext from "@/components/refunds/CaseContext";
import { REFUND_LABEL, decideRefund, fetchRefundHistory, fetchRefundQueue, subscribeRefunds, type RefundRequest } from "@/lib/refunds";
import { sendRefund, settleRefunds } from "@/lib/payments";
import { formatCents } from "@/lib/servicesCore";

/** Fila de reembolsos: decidir pedidos e registrar o estorno depois que o dinheiro voltou ao cliente. */
export default function AdminRefunds() {
  const confirm = useConfirm();
  const ask = (o: ConfirmOptions, fn: () => unknown) => void confirm(o).then((ok) => { if (ok) void fn(); });
  const { isAdmin } = usePlatformConfig();
  const [rows, setRows] = useState<RefundRequest[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState<RefundRequest[]>([]);

  const load = useCallback(async () => {
    setRows(await fetchRefundQueue());
    setHistory(await fetchRefundHistory());
  }, []);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (!isAdmin) return;
    void load();
    void settleRefunds().then((n) => n > 0 && void loadRef.current());
    const stop = subscribeRefunds(() => void loadRef.current());
    return stop;
  }, [isAdmin, load]);

  if (!isAdmin) return null;

  const run = async (id: string, fn: () => Promise<string | null>, okMsg: string) => {
    setBusy(id);
    const error = await fn();
    setBusy(null);
    if (error) return void toast.error(error);
    toast.success(okMsg);
    await load();
  };

  return (
    <Card className="p-5">
      <h2 className="font-display font-bold text-xl">Reembolsos</h2>
      <p className="text-sm text-muted-foreground mt-1">
        Pedidos depois do início ficam aqui. “Aprovar e devolver” avisa o cliente e a casa e devolve o valor integral pelo Stripe, a partir da conta da casa. Se a devolução falhar, o pedido continua aprovado e você pode tentar de novo em “Devolver ao cliente”.
      </p>
      {rows === null && <p className="text-sm text-muted-foreground mt-4">Carregando…</p>}
      {rows !== null && rows.length === 0 && <p className="text-sm text-muted-foreground mt-4">Nenhum pedido em aberto.</p>}
      <div className="mt-4 space-y-4">
        {(rows ?? []).map((r) => (
          <div key={r.id} {...focusRow(r.id)} className="border-t border-border/60 pt-4 first:border-0 first:pt-0">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{r.clientName}</strong>
              <span className="text-muted-foreground text-sm">→ {r.houseName}</span>
              <Badge tone={r.status === "pendente" ? "gold" : "primary"}>{r.status === "pendente" ? "Para decidir" : "Aprovado: aguardando estorno"}</Badge>
              <span className="text-sm ml-auto font-semibold">{formatCents(r.amountCents)}</span>
            </div>
            <div className="text-xs text-muted-foreground mt-1">
              {r.reservationId ? "Vaga em ritual" : "Pedido de serviço"} · {r.kind === "antes_do_inicio" ? "cancelado antes do início" : "pedido depois do início"} · {new Date(r.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
            </div>
            {r.reason && <p className="text-sm mt-2 whitespace-pre-line">{r.reason}</p>}
            <CaseContext refundId={r.id} />
            {r.status === "pendente" ? (
              <div className="mt-3 space-y-2">
                <Textarea rows={2} maxLength={800} value={notes[r.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} placeholder="Justificativa (obrigatória para recusar; o cliente lê)" />
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy === r.id}
                    onClick={() => ask({ title: "Aprovar e devolver ao cliente?", message: "A devolução é integral, sai da conta da casa pelo Stripe e não pode ser desfeita.", confirmLabel: "Aprovar e devolver", danger: true },
                      () => run(r.id, async () => (await decideRefund(r.id, true, notes[r.id] ?? "")) ?? (await sendRefund(r.id)), "Reembolso aprovado e valor devolvido ao cliente."))}
                  >
                    Aprovar e devolver
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => void run(r.id, () => decideRefund(r.id, false, notes[r.id] ?? ""), "Pedido recusado. Cliente e casa foram avisados.")}>Recusar</Button>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <Button
                  size="sm"
                  disabled={busy === r.id}
                  onClick={() => ask({ title: "Devolver o valor ao cliente?", message: "A devolução é integral, sai da conta da casa pelo Stripe e não pode ser desfeita.", confirmLabel: "Devolver", danger: true }, () => run(r.id, () => sendRefund(r.id), "Valor devolvido ao cliente."))}
                >
                  Devolver ao cliente
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>
      {history.length > 0 && (
        <div className="mt-6 border-t border-border/60 pt-4">
          <h3 className="font-display font-bold text-base">Histórico</h3>
          <p className="text-xs text-muted-foreground mt-1">Cancelamentos antes do início são devolvidos automaticamente e aparecem aqui como registro.</p>
          <ul className="mt-3 space-y-2 text-sm">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <strong>{r.clientName}</strong>
                <span className="text-muted-foreground">→ {r.houseName}</span>
                <Badge tone={r.status === "reembolsado" ? "forest" : "muted"}>{REFUND_LABEL[r.status]}</Badge>
                <span className="text-xs text-muted-foreground">{r.kind === "antes_do_inicio" ? "antes do início" : "depois do início"} · {new Date(r.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>
                <span className="ml-auto font-semibold">{formatCents(r.amountCents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
