import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button, Card } from "@/components/base";
import { paymentsEnabledFor } from "@/lib/consents";
import { fetchFirstSteps } from "@/lib/firstSteps";
import { firstSteps, progress, readState, writeState, type FirstStep } from "@/lib/firstStepsCore.js";
import { publicHouseUrl } from "@/lib/publicHouse";

/** Guia da casa que está começando. Some sozinho quando tudo está pronto, e a casa pode escondê-lo antes. */
export default function FirstStepsCard({ ownerId, assistantReplies }: { ownerId: string; assistantReplies: number }) {
  const nav = useNavigate();
  const [steps, setSteps] = useState<FirstStep[] | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [hidden, setHidden] = useState(() => readState(ownerId) !== null);
  useEffect(() => {
    if (hidden) return;
    let alive = true;
    void Promise.all([fetchFirstSteps(ownerId), paymentsEnabledFor(ownerId)]).then(([d, payments]) => {
      if (!alive) return;
      const s = firstSteps(d, { ownerId, payments, assistantReplies });
      if (s && s.every((x) => x.done)) writeState(ownerId, "ok");
      setSlug(d?.slug ?? null); setSteps(s);
    }).catch(() => { /* sem leitura, o guia não aparece */ });
    return () => { alive = false; };
  }, [ownerId, assistantReplies, hidden]);
  if (hidden || !steps) return null;
  const p = progress(steps);
  if (!p.next) return null;
  const go = async (s: FirstStep) => {
    if (s.to) return nav(s.to);
    if (!slug) return nav(`/casa/${ownerId}`);
    try { await navigator.clipboard.writeText(publicHouseUrl(slug)); toast.success("Link copiado. Agora é só mandar."); } catch { toast.error("Não foi possível copiar. O link está em Divulgar a casa, no fim desta página."); }
  };
  return (
    <Card className="space-y-3 border-gold/50 p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold">Prepare a sua casa para receber</h2>
          <p className="text-sm text-muted-foreground">{p.done} de {p.total} prontos</p>
        </div>
        <button type="button" aria-label="Esconder este guia" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { writeState(ownerId, "fechado"); setHidden(true); }}><X className="h-4 w-4" aria-hidden /></button>
      </div>
      <div role="progressbar" aria-label="Preparação da casa" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(p.done / p.total) * 100}%` }} /></div>
      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-3 text-sm">
            <span aria-hidden className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border ${s.done ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{s.done && <Check className="h-3 w-3" />}</span>
            <div className="min-w-0 flex-1">
              <p className={s.done ? "text-muted-foreground" : "font-semibold"}>{s.title}{s.done && <span className="sr-only"> (pronto)</span>}</p>
              {s.id === p.next?.id && <><p className="text-muted-foreground">{s.text}</p><Button size="sm" className="mt-2" onClick={() => void go(s)}>{s.action}</Button></>}
            </div>
            {!s.done && s.id !== p.next?.id && <button type="button" className="min-h-11 shrink-0 text-sm font-semibold text-primary hover:underline" onClick={() => void go(s)}>{s.action}</button>}
          </li>
        ))}
      </ol>
    </Card>
  );
}
