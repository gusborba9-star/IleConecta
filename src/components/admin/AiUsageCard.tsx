import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Button, Card, Input } from "@/components/base";
import { usePlatformConfig } from "@/contexts/PlatformConfigContext";
import { supabase } from "@/lib/supabase";
import { MOTIVO, usd } from "@/lib/aiBudgetCore.js";
import { DOLAR_PADRAO, FUNCAO, PERIODOS, RESULTADO, dimensionar, lerDolar, periodo, periodoValido, reais, usoCsv, type AiUsage } from "@/lib/aiUsageCore.js";

const n = (x: number) => Number(x || 0).toLocaleString("pt-BR");
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pc = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const minuscula = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const fino = (micro: number) => `US$ ${(micro / 1e6).toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;

/** Medição da IA: quanto custou, por casa, funcionalidade e modelo, e o que isso sugere para o teto e os pacotes de créditos. Só o dono vê. */
export default function AiUsageCard() {
  const { config } = usePlatformConfig();
  const [id, setId] = useState("30");
  const [datas, setDatas] = useState(() => periodo("30"));
  const [rel, setRel] = useState<AiUsage | null>(null);
  const [erro, setErro] = useState("");
  const [dolar, setDolar] = useState(String(DOLAR_PADRAO).replace(".", ","));
  const p = useMemo(() => (id === "datas" ? datas : periodo(id)), [id, datas]);
  const ruim = id === "datas" ? periodoValido(p) : null;
  const load = useCallback(async () => {
    if (!supabase || ruim) return;
    setErro(""); setRel(null);
    const { data, error } = await supabase.rpc("admin_ai_usage", { p_from: p.from, p_to: p.to });
    if (error || !data) return setErro(error?.code === "PGRST202" ? "A medição da IA entra no ar com a próxima atualização do banco." : "Não foi possível carregar a medição da IA.");
    setRel(data as AiUsage);
  }, [p, ruim]);
  useEffect(() => { void load(); }, [load]);
  const baixar = () => {
    if (!rel) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([usoCsv(rel)], { type: "text/csv;charset=utf-8" }));
    a.download = `uso-da-ia-${rel.from}-a-${rel.to}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const cot = lerDolar(dolar) ?? DOLAR_PADRAO, d = rel ? dimensionar(rel, { dolar: cot, planos: config.pricing.plans }) : null, t = rel?.total;
  const semCasa = rel && t ? t.micro - rel.by_house.reduce((a, c) => a + c.micro, 0) : 0;
  return (
    <Card className="p-5 space-y-4">
      <div>
        <h2 className="font-display font-bold text-lg">Uso da IA por casa</h2>
        <p className="text-xs text-muted-foreground">Custo real de cada resposta, por casa, funcionalidade e modelo. Não guarda conversa nem mostra pessoas. Os dias viram à meia-noite UTC, como no OpenRouter.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-muted-foreground">Período
          <select aria-label="Período da medição" className="mt-1 block h-auto min-h-11 max-w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground" value={id} onChange={(e) => { if (e.target.value === "datas") setDatas(p); setId(e.target.value); }}>{PERIODOS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        </label>
        {id === "datas" && <>
          <label className="text-xs text-muted-foreground">De<Input type="date" className="mt-1" value={datas.from} onChange={(e) => setDatas({ ...datas, from: e.target.value })} /></label>
          <label className="text-xs text-muted-foreground">Até<Input type="date" className="mt-1" value={datas.to} onChange={(e) => setDatas({ ...datas, to: e.target.value })} /></label>
        </>}
        <Button variant="outline" onClick={baixar} disabled={!rel?.detail.length}><Download className="h-4 w-4" aria-hidden /> Baixar planilha</Button>
      </div>
      {ruim && <p role="alert" className="text-sm text-destructive">{ruim}</p>}
      {erro && <p className="text-sm text-muted-foreground">{erro}</p>}
      {!ruim && !erro && !rel && <p role="status" className="text-sm text-muted-foreground">Carregando…</p>}
      {rel && t && t.uses === 0 && <p className="text-sm text-muted-foreground">Nenhum uso da IA neste período.</p>}
      {rel && t && t.uses > 0 && <>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Dado rotulo="Custo no período" valor={usd(t.micro)} nota={brl(reais(t.micro, cot))} />
          <Dado rotulo="Respostas a clientes" valor={n(t.answers)} nota={`${n(t.uses)} usos ao todo`} />
          <Dado rotulo="Custo por resposta" valor={fino(t.avg_answer)} nota={`95% custam até ${fino(t.p95_answer)}`} />
          <Dado rotulo="Lido do cache" valor={pc(t.prompt ? (t.cached / t.prompt) * 100 : 0)} nota="dos tokens de entrada" />
        </dl>
        {t.estimated > 0 && <p className="text-xs text-muted-foreground">{n(t.estimated)} com custo estimado por nós, porque o provedor não informou.</p>}
        <Bloco titulo="Por casa">
          {rel.by_house.map((c) => (
            <li key={c.id} className="rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-x-3"><strong className="min-w-0 break-words">{c.house}</strong><span className="shrink-0">{usd(c.micro)}</span></div>
              <p className="text-xs text-muted-foreground">{config.pricing.plans[c.plan as "base"]?.name ?? "Sem plano"} · {n(c.answers)} respostas{c.limit ? ` (franquia do mês: ${n(c.limit)})` : ""} · {n(c.sales)} com botão de pagamento · {n(c.handoffs)} passadas para a casa{c.credits ? ` · ${n(c.credits)} pagas com créditos` : ""}{c.lost ? ` · ${n(c.lost)} perdidas, ${usd(c.lost_micro)}` : ""}. Dia de maior gasto: {usd(c.peak_micro)}.</p>
            </li>
          ))}
          {semCasa > 0 && <li className="flex justify-between gap-3 rounded-xl border border-border p-3 text-sm"><span>Fora das casas (Conecta e testes)</span><span className="shrink-0">{usd(semCasa)}</span></li>}
        </Bloco>
        <div className="grid gap-4 sm:grid-cols-2">
          <Bloco titulo="Por funcionalidade">{rel.by_feature.map((f) => <Linha key={f.op + f.outcome} a={`${FUNCAO[f.op] ?? f.op}: ${minuscula(RESULTADO[f.outcome] ?? f.outcome)}`} b={`${usd(f.micro)} · ${n(f.uses)}`} />)}</Bloco>
          <Bloco titulo="Por modelo">{rel.by_model.map((m) => <Linha key={m.model} a={m.model} b={`${usd(m.micro)} · ${n(m.uses)}`} />)}</Bloco>
        </div>
        {rel.denied.length > 0 && <Bloco titulo="Recusados pelos limites">{rel.denied.map((x) => <Linha key={x.reason} a={MOTIVO[x.reason] ?? x.reason} b={n(x.n)} />)}</Bloco>}
        {d && <section className="space-y-3 rounded-xl bg-muted/50 p-4">
          <h3 className="text-sm font-semibold">O que os dados sugerem</h3>
          {!d.suficiente && <p role="note" className="text-sm"><strong>Amostra pequena:</strong> {d.faltas.join(", ")}. Use só como acompanhamento, ainda não para decidir preço ou limite.</p>}
          <p className="text-sm">No ritmo medido em {d.dias} {d.dias === 1 ? "dia" : "dias"}, 30 dias custam <strong>{usd(d.ritmo)}</strong>. Com folga de 50%, o teto seria <strong>US$ {d.tetoSugerido}</strong>. Se todas estas casas usassem a franquia inteira: {usd(d.cheia)}.</p>
          <ul className="space-y-1 text-sm">{d.porPlano.map((x) => <li key={x.plan}>{x.nome} ({x.casas} {x.casas === 1 ? "casa" : "casas"}): {usd(x.medio)} por casa ao mês{x.pct !== null ? `, ${pc(x.pct)} da mensalidade` : ""}. Franquia inteira: {usd(x.cheio)}{x.pctCheio !== null ? `, ${pc(x.pctCheio)}` : ""}.</li>)}</ul>
          <ul className="space-y-1 text-sm">{d.pacotes.map((x) => <li key={x.n}>Pacote de {x.n} respostas, vendido a {brl(x.preco)}: custa até {brl(x.custo)} ({pc(x.pct)}).</li>)}</ul>
          <label className="block text-xs text-muted-foreground">Dólar usado nas contas (R$), com os 5,5% da compra de créditos<Input className="mt-1 block max-w-32" inputMode="decimal" value={dolar} onChange={(e) => setDolar(e.target.value)} /></label>
          {lerDolar(dolar) === null && <p role="alert" className="text-xs text-destructive">Informe um valor entre 1 e 50. Enquanto isso, vale {String(DOLAR_PADRAO).replace(".", ",")}.</p>}
        </section>}
      </>}
    </Card>
  );
}
const Dado = ({ rotulo, valor, nota }: { rotulo: string; valor: string; nota: string }) => <div className="min-w-0"><dt className="text-xs text-muted-foreground">{rotulo}</dt><dd className="font-semibold">{valor}<span className="block text-xs font-normal text-muted-foreground">{nota}</span></dd></div>;
const Bloco = ({ titulo, children }: { titulo: string; children: ReactNode }) => <div className="min-w-0"><h3 className="text-sm font-semibold">{titulo}</h3><ul className="mt-1 space-y-2">{children}</ul></div>;
const Linha = ({ a, b }: { a: string; b: string }) => <li className="flex justify-between gap-3 text-sm"><span className="min-w-0 break-words">{a}</span><span className="shrink-0">{b}</span></li>;
