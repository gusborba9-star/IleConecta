import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button, Card, Input } from "@/components/base";
import { supabase } from "@/lib/supabase";
import { LIMITES, MOTIVO, OPERACAO, lerLimites, pct, projecao, usd, type AiBudgetConfig } from "@/lib/aiBudgetCore.js";

type Linha = { n: number; micro: number };
type Dados = { config: AiBudgetConfig; month_micro: number; day_micro: number; unknown: number; answers: number; by_op: (Linha & { op: string })[]; by_house: (Linha & { house: string })[]; denied: { reason: string; n: number }[] };

/** Orçamento da IA: quanto já foi, onde, o que foi recusado e os limites. Quem recusa é o banco, antes de cada chamada ao modelo. */
export default function AiBudgetCard() {
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [rasc, setRasc] = useState<Record<string, string>>({});
  const [motivo, setMotivo] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_ai_budget");
    if (error || !data) return setErro(error?.code === "PGRST202" ? "O controle de orçamento da IA entra no ar com a próxima atualização do banco." : "Não foi possível carregar o orçamento da IA.");
    const x = data as Dados;
    setErro(""); setD(x); setRasc(Object.fromEntries(LIMITES.map((l) => [l.k, String(x.config[l.k]).replace(".", ",")])));
  };
  useEffect(() => { void load(); }, []);
  const salvar = async () => {
    if (!supabase || !d) return;
    const r = lerLimites(rasc);
    if (r.erro || !r.valor) return void toast.error(r.erro ?? "Confira os limites.");
    if (motivo.trim().length < 3) return void toast.error("Informe o motivo da mudança.");
    setBusy(true);
    const { error } = await supabase.rpc("admin_set_ai_budget", { p_value: r.valor, p_reason: motivo.trim() });
    setBusy(false);
    if (error) return void toast.error("Não foi possível salvar os limites.");
    setMotivo(""); toast.success("Limites da IA atualizados."); await load();
  };
  if (erro) return <Card className="p-5"><h2 className="font-display font-bold text-lg">Orçamento da IA</h2><p className="mt-1 text-sm text-muted-foreground">{erro}</p></Card>;
  if (!d) return <Card className="p-5 text-sm text-muted-foreground" role="status">Carregando…</Card>;
  const p = pct(d.month_micro, d.config.month_usd), prev = projecao(d.month_micro);
  return (
    <Card className="p-5 space-y-4">
      <div>
        <h2 className="font-display font-bold text-lg">Orçamento da IA</h2>
        <p className="text-xs text-muted-foreground">Cada resposta reserva o custo antes de chamar o modelo. No limite, a IA para e a mensagem do cliente vai direto para a casa. O mês e o dia viram à meia-noite UTC.</p>
      </div>
      <div className="space-y-1">
        <p className="text-sm"><strong>{usd(d.month_micro)}</strong> de {usd(d.config.month_usd * 1e6)} neste mês ({p}%). Hoje: {usd(d.day_micro)}.</p>
        <div role="progressbar" aria-label="Uso do teto do mês" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full ${p >= 80 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${p}%` }} /></div>
        <p className="text-xs text-muted-foreground">{d.answers} {d.answers === 1 ? "uso" : "usos"} no mês{prev !== null ? `; no ritmo atual, o mês fecha em ${usd(prev)}` : ""}.{d.unknown > 0 ? ` ${d.unknown} com custo estimado por nós, porque o provedor não informou.` : ""}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Lista titulo="Por operação" vazio="Nenhum uso neste mês." linhas={d.by_op.map((x) => [OPERACAO[x.op] ?? x.op, `${usd(x.micro)} · ${x.n}`])} />
        <Lista titulo="Casas que mais usam" vazio="Nenhuma casa usou neste mês." linhas={d.by_house.map((x) => [x.house, `${usd(x.micro)} · ${x.n}`])} />
      </div>
      {d.denied.length > 0 && <Lista titulo="Pedidos recusados no mês" vazio="" linhas={d.denied.map((x) => [MOTIVO[x.reason] ?? x.reason, String(x.n)])} />}
      <div className="grid gap-3 sm:grid-cols-2">
        {LIMITES.map((l) => <label key={l.k} className="block text-xs text-muted-foreground">{l.label}<Input className="mt-1" inputMode="decimal" value={rasc[l.k] ?? ""} onChange={(e) => setRasc({ ...rasc, [l.k]: e.target.value })} /></label>)}
      </div>
      <p className="text-xs text-muted-foreground">Avisos ao dono em 50%, 75%, 90% e 100% do mês. Os testes do painel param aos 80% do teto e a Conecta aos 90%, para sobrar para os clientes das casas.</p>
      <Input aria-label="Motivo da mudança dos limites" placeholder="Motivo (fica registrado na auditoria)" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} />
      <Button onClick={() => void salvar()} disabled={busy}>{busy ? "Salvando…" : "Salvar limites da IA"}</Button>
    </Card>
  );
}
function Lista({ titulo, linhas, vazio }: { titulo: string; linhas: string[][]; vazio: string }) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{titulo}</h3>
      {linhas.length === 0 ? <p className="text-sm text-muted-foreground">{vazio}</p> : <ul className="mt-1 space-y-1 text-sm">{linhas.map(([a, b], i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 break-words">{a}</span><span className="shrink-0 text-muted-foreground">{b}</span></li>)}</ul>}
    </div>
  );
}
