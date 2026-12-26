import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { Button, Card } from "@/components/base";
import { useApp } from "@/contexts/AppContext";
import { fetchOperator } from "@/lib/operator";
import type { OperatorPublic } from "@/lib/operatorCore.js";
import { fetchReceipt, type Receipt } from "@/lib/statement";
import { receiptCode } from "@/lib/statementCore";
import { formatCents } from "@/lib/servicesCore";

const dt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** Comprovante de pagamento da própria pessoa. Não é nota fiscal: quem presta o serviço é a casa. */
export default function ReceiptPage() {
  const { id = "" } = useParams();
  const { currentUser } = useApp();
  const [r, setR] = useState<Receipt | null | undefined>(undefined);
  const [op, setOp] = useState<OperatorPublic | null>(null);
  useEffect(() => { let alive = true; void fetchReceipt(id).then((x) => alive && setR(x)); void fetchOperator().then((x) => alive && setOp(x)); return () => { alive = false; }; }, [id]);
  if (r === undefined) return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Carregando…</p>;
  if (r === null) return <Card className="mx-auto max-w-xl p-8 text-center"><h1 className="font-display text-2xl font-bold">Comprovante não encontrado</h1><p className="mt-1 text-sm text-muted-foreground">Ele aparece aqui depois que o pagamento é confirmado, e só para quem pagou.</p><Link to="/perfil?aba=atividade" className="mt-4 inline-block"><Button variant="outline">Ver minha atividade</Button></Link></Card>;
  const rows: [string, string][] = [["Código", receiptCode(r.id)], ["Compra", r.title], ...(r.houseName ? [["Casa", r.houseName] as [string, string]] : []), ...(r.when ? [["Data marcada", `${dt(r.when)} (Brasília)`] as [string, string]] : []), ["Pago por", currentUser?.name ?? ""], ["Pago em", `${dt(r.paidAt)} (Brasília)`], ["Forma", r.method]];
  return (
    <Card className="print-area mx-auto max-w-xl space-y-4 break-words p-4 [overflow-wrap:anywhere] sm:p-6">
      <div><p className="text-sm text-muted-foreground">Ilê Conecta</p><h1 className="font-display text-2xl font-bold">Comprovante de pagamento</h1></div>
      {r.status === "estornado" && <p role="status" className="rounded-xl bg-muted p-3 text-sm font-semibold">Este pagamento foi devolvido. O valor volta pelo mesmo meio usado na compra.</p>}
      <p className="font-display text-3xl font-bold">{formatCents(r.cents)}</p>
      <dl className="divide-y divide-border text-sm">{rows.map(([k, v]) => <div key={k} className="flex flex-wrap justify-between gap-x-4 py-2"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words text-right font-medium">{v}</dd></div>)}</dl>
      <p className="text-xs text-muted-foreground">Pagamento processado pelo Stripe na conta da casa, com intermediação da plataforma{op?.name ? `, operada por ${op.name}${op.document ? ` (${op.document})` : ""}` : ""}. Este comprovante não é nota fiscal: ela é emitida, quando for o caso, por quem presta o serviço.</p>
      <div className="flex flex-wrap gap-2 print:hidden"><Button className="h-auto min-h-11 whitespace-normal py-2" onClick={() => window.print()}><Printer className="h-4 w-4" aria-hidden /> Imprimir ou salvar em PDF</Button><Link to="/suporte"><Button variant="outline">Preciso de ajuda</Button></Link></div>
    </Card>
  );
}
