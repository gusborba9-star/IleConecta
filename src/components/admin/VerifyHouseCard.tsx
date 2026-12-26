import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card, Input } from "@/components/base";
import { useAskReason } from "@/components/base/Confirm";
import { searchHousesToVerify, setHouseVerified, type VerifyRow } from "@/lib/contentReports";

/** Selo "Verificada": só o dono da plataforma dá ou retira, com motivo no histórico. */
export default function VerifyHouseCard() {
  const askReason = useAskReason();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<VerifyRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const last = useRef(0); // resposta atrasada de uma busca antiga não cobre a mais nova
  const load = useCallback(async (v: string) => { const n = ++last.current; const found = await searchHousesToVerify(v); if (n === last.current) setRows(found); }, []);
  useEffect(() => { const t = window.setTimeout(() => void load(q), 250); return () => window.clearTimeout(t); }, [q, load]);
  const change = async (r: VerifyRow) => {
    const why = await askReason({ title: r.verified ? `Retirar o selo de ${r.name}?` : `Dar o selo a ${r.name}?`, message: r.verified ? "A casa é avisada." : "Escreva como você conferiu que a casa existe e quem responde por ela. Não escreva número de documento.", min: 10, confirmLabel: r.verified ? "Retirar selo" : "Dar selo" });
    if (!why) return;
    setBusy(r.id);
    const error = await setHouseVerified(r.id, !r.verified, why);
    setBusy(null);
    if (error) return void toast.error(error);
    toast.success(r.verified ? "Selo retirado." : "Selo concedido.");
    await load(q);
  };
  return (
    <Card className="p-5 space-y-3">
      <h2 className="font-display font-bold text-lg">Selo de casa verificada</h2>
      <p className="text-sm text-muted-foreground">O selo aparece na página da casa e nas buscas. Dê só depois de conferir a casa.</p>
      <Input aria-label="Buscar casa" placeholder="Nome da casa" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className="min-w-0 flex-1 break-words font-semibold">{r.name}</span>
            {r.verified && <Badge tone="gold">Verificada</Badge>}
            <Button size="sm" variant="outline" aria-label={r.verified ? `Retirar selo de ${r.name}` : `Dar selo a ${r.name}`} disabled={busy !== null} onClick={() => void change(r)}>{r.verified ? "Retirar selo" : "Dar selo"}</Button>
          </li>
        ))}
      </ul>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma casa encontrada.</p>}
    </Card>
  );
}
