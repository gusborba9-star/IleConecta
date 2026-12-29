import { useCallback, useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Badge, Button, Card } from "@/components/base";
import { fetchStatement } from "@/lib/statement";
import { KIND_LABEL, STATUS_LABEL, day, months, receiptCode, statementCsv, totals, type StatementRow } from "@/lib/statementCore";
import { formatCents } from "@/lib/servicesCore";

/** Vendas e extrato: o que cada cliente pagou, o que ficou com a plataforma, a tarifa do pagamento, o que voltou e o líquido da casa. */
export default function StatementCard() {
  const list = useMemo(() => months(), []);
  const [month, setMonth] = useState(list[0].id);
  const [rows, setRows] = useState<StatementRow[] | null | string>(null);
  const [all, setAll] = useState(false);
  const period = list.find((m) => m.id === month) ?? list[0];
  const load = useCallback(async () => { setRows(null); setRows(await fetchStatement(period.from, period.to)); }, [period]);
  useEffect(() => { setAll(false); void load(); }, [load]);
  const ok = Array.isArray(rows) ? rows : [], t = totals(ok), shown = all ? ok : ok.slice(0, 20);
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([statementCsv(ok)], { type: "text/csv;charset=utf-8" }));
    a.download = `extrato-${period.id}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const Line = ({ label, v, strong = false }: { label: string; v: string; strong?: boolean }) => <div className={`flex flex-wrap justify-between gap-x-3 ${strong ? "border-t border-border pt-2 font-semibold" : ""}`}><dt className={strong ? "" : "text-muted-foreground"}>{label}</dt><dd className="ml-auto">{v}</dd></div>;
  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 font-display text-lg font-bold">Vendas e extrato</h2>
        <select aria-label="Mês do extrato" className="h-auto min-h-11 max-w-full rounded-xl border border-border bg-card px-3 text-sm" value={month} onChange={(e) => setMonth(e.target.value)}>
          {list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>
      {rows === null ? <p role="status" className="text-sm text-muted-foreground">Carregando…</p>
        : typeof rows === "string" ? <div role="alert" className="text-sm"><p>{rows}</p><Button size="sm" variant="outline" className="mt-2" onClick={() => void load()}>Tentar de novo</Button></div>
        : ok.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma venda pela plataforma neste mês.</p>
        : (
          <>
            <dl className="space-y-1.5 rounded-xl bg-muted/50 p-4 text-sm">
              <Line label={`Pago pelos clientes (${t.count} ${t.count === 1 ? "venda" : "vendas"})`} v={formatCents(t.gross)} />
              {t.refunded > 0 && <Line label="Devolvido a clientes" v={`− ${formatCents(t.refunded)}`} />}
              <Line label="Comissão da plataforma" v={`− ${formatCents(t.fee)}`} />
              <Line label="Tarifa do pagamento (Stripe)" v={`− ${formatCents(t.provider)}`} />
              {t.adjust !== 0 && <Line label={t.adjust < 0 ? "Retirado por contestação no banco" : "Devolvido à casa pelo banco"} v={`${t.adjust < 0 ? "− " : ""}${formatCents(Math.abs(t.adjust))}`} />}
              <Line label="Líquido da casa" v={formatCents(t.net)} strong />
            </dl>
            {t.pending > 0 && <p className="text-xs text-muted-foreground">{t.pending === 1 ? "Uma venda ainda espera" : `${t.pending} vendas ainda esperam`} o Stripe informar a tarifa. O líquido pode baixar um pouco.</p>}
            <ul className="divide-y divide-border">
              {shown.map((r) => (
                <li key={r.id} className="py-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="break-words font-semibold">{r.title}</p><p className="text-xs text-muted-foreground">{[day(r.paidAt), KIND_LABEL[r.kind], r.person, r.method, receiptCode(r.id)].filter(Boolean).join(" · ")}</p></div>
                    <div className="shrink-0 text-right"><p className="font-semibold">{formatCents(r.net)}</p><p className="text-xs text-muted-foreground">de {formatCents(r.gross)}</p></div>
                  </div>
                  {r.status !== "recebido" && <Badge tone={r.status === "em_contestacao" || r.status === "contestacao_perdida" ? "danger" : "muted"} className="mt-1">{STATUS_LABEL[r.status]}</Badge>}
                  {r.status === "em_contestacao" && <p className="mt-1 text-xs text-muted-foreground">O cliente contestou esta compra no banco. {r.adjust < 0 ? `O Stripe retirou ${formatCents(-r.adjust)} (a compra e a tarifa da contestação) até a decisão.` : "O valor fica retido até a decisão."} <a className="font-semibold underline" href="https://dashboard.stripe.com/disputes" target="_blank" rel="noopener noreferrer">Responder no Stripe</a></p>}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              {ok.length > shown.length && <Button size="sm" variant="outline" onClick={() => setAll(true)}>Ver as {ok.length} vendas</Button>}
              <Button size="sm" variant="outline" onClick={download}><Download className="h-4 w-4" aria-hidden /> Baixar planilha</Button>
            </div>
          </>
        )}
      <p className="text-xs text-muted-foreground">O dinheiro cai direto na sua conta Stripe; as datas de depósito aparecem lá. Mensalidade paga em mãos não entra aqui.</p>
    </Card>
  );
}
