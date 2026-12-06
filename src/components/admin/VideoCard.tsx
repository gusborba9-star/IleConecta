import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card } from "@/components/base";
import { useApp } from "@/contexts/AppContext";
import { fetchAdminVideoUsage, fetchVideoConfig, saveVideoConfig, setupDailyWebhook, type AdminVideoUsageRow } from "@/lib/video";
import { PROVIDER_LABEL, VIDEO_PROVIDERS, VIDEO_STATES, VIDEO_STATE_LABEL, readVideoConfig, type VideoConfig } from "@/lib/videoCore";

const selectCls = "h-11 w-full rounded-[14px] border border-input bg-card px-3 text-sm";

/** Reuniões por vídeo: liga, desliga ou libera só para casas de teste, escolhe o serviço das próximas reuniões e cadastra o aviso do Daily. */
export default function VideoCard() {
  const { currentUser } = useApp();
  const [cfg, setCfg] = useState<VideoConfig | null>(null);
  const [betaText, setBetaText] = useState("");
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<AdminVideoUsageRow[]>([]);
  useEffect(() => { void fetchAdminVideoUsage().then(setUsage); }, []);
  useEffect(() => { void fetchVideoConfig().then((c) => { setCfg(c); setBetaText(c.beta_houses.join("\n")); }); }, []);
  if (!cfg) return null;
  const save = async () => {
    const ids = betaText.split(/[\s,;]+/).filter(Boolean);
    const next = readVideoConfig({ ...cfg, beta_houses: ids });
    if (ids.length !== next.beta_houses.length) return void toast.error("Há um código de casa inválido na lista.");
    setBusy(true);
    const ok = await saveVideoConfig(next);
    setBusy(false);
    if (!ok) return void toast.error("Não consegui salvar.");
    setCfg(next);
    toast.success("Vídeo atualizado.");
  };
  const addMine = () => {
    if (!currentUser?.id) return;
    if (!betaText.includes(currentUser.id)) setBetaText((t) => (t.trim() ? `${t.trim()}\n${currentUser.id}` : currentUser.id));
  };
  const webhook = async () => {
    setBusy(true);
    const r = await setupDailyWebhook();
    setBusy(false);
    if (r.ok) toast.success("Aviso do Daily cadastrado."); else toast.error(r.error ?? "Falhou.");
  };
  return (
    <Card className="space-y-3 p-5" data-testid="video-admin">
      <h2 className="font-display text-lg font-bold">Reuniões por vídeo</h2>
      <p className="text-xs text-muted-foreground">O vídeo só funciona para casas cujo plano tenha minutos (matriz de planos). Trocar o serviço vale só para as reuniões marcadas depois; as já marcadas seguem no serviço em que foram criadas.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="vc-state" className="mb-1 block text-xs text-muted-foreground">Estado</label>
          <select id="vc-state" className={selectCls} value={cfg.state} onChange={(e) => setCfg({ ...cfg, state: e.target.value as VideoConfig["state"] })}>
            {VIDEO_STATES.map((s) => <option key={s} value={s}>{VIDEO_STATE_LABEL[s]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="vc-prov" className="mb-1 block text-xs text-muted-foreground">Serviço das novas reuniões</label>
          <select id="vc-prov" className={selectCls} value={cfg.provider} onChange={(e) => setCfg({ ...cfg, provider: e.target.value as VideoConfig["provider"] })}>
            {VIDEO_PROVIDERS.map((p) => <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="vc-beta" className="mb-1 block text-xs text-muted-foreground">Casas de teste (um código de conta por linha; vale no estado "Só casas de teste")</label>
        <textarea id="vc-beta" value={betaText} onChange={(e) => setBetaText(e.target.value)} rows={3} className="w-full rounded-[14px] border border-input bg-card p-3 font-mono text-xs" />
        <Button variant="outline" size="sm" className="mt-2" onClick={addMine}>Incluir a minha conta</Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void save()} disabled={busy}>{busy ? "Salvando…" : "Salvar"}</Button>
        <Button variant="outline" onClick={() => void webhook()} disabled={busy}>Cadastrar aviso do Daily</Button>
      </div>
      <p className="text-xs text-muted-foreground">"Cadastrar aviso do Daily" registra, uma única vez, o endereço que recebe entradas e saídas para contar os minutos. Na LiveKit o aviso é cadastrado no painel dela e a administração do sistema confirma.</p>
      <div className="space-y-2 border-t border-border pt-3" data-testid="video-usage">
        <h3 className="text-sm font-semibold">Consumo do mês por casa</h3>
        {usage.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nenhuma casa usou vídeo neste mês.</p>
        ) : (
          <ul className="divide-y divide-border">
            {usage.map((u) => (
              <li key={u.houseId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{u.houseName}</span>
                <span className="text-xs text-muted-foreground">
                  {u.used} min{u.cap > 0 ? ` de ${u.cap} (${u.pct}%)` : " (sem franquia no plano)"} · {u.meetings} {u.meetings === 1 ? "reunião" : "reuniões"}{u.activities > 0 ? `, ${u.activities} ao vivo` : ""}
                </span>
                {u.cap > 0 && u.pct >= 80 && <Badge tone={u.pct >= 100 ? "danger" : "gold"}>{u.pct >= 100 ? "Limite atingido" : "Perto do limite"}</Badge>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
