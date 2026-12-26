import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { CalendarDays, CheckCircle2, MapPin, Search, Star } from "lucide-react";
import { Avatar, Badge, Button, Card, Input } from "@/components/base";
import { useApp } from "@/contexts/AppContext";
import { INTENTS } from "@/lib/intentsCore.js";
import { fetchExplore } from "@/lib/explore";
import { filterHouses, promotedFirst, statesOf, type ExploreHouse } from "@/lib/exploreCore";
import { usePromoRanking } from "@/lib/usePromoRanking";
import { formatCents } from "@/lib/servicesCore";
import { cn } from "@/lib/utils";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** Descoberta aberta: qualquer pessoa conhece as casas antes de criar conta. Conversar, reservar e pagar continuam pedindo login. */
export default function Explore() {
  const { currentUser } = useApp();
  const [params, setParams] = useSearchParams();
  const [houses, setHouses] = useState<ExploreHouse[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const promo = usePromoRanking(!currentUser);
  const q = params.get("q") ?? "", state = params.get("uf") ?? "", intentId = params.get("intencao") ?? "", mode = params.get("modo") ?? "";
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };

  useEffect(() => {
    if (currentUser) return;
    let alive = true;
    setFailed(false);
    void fetchExplore().then((r) => { if (alive) { setHouses(r.houses); setFailed(r.error); } });
    return () => { alive = false; };
  }, [currentUser, tick]);

  const intent = INTENTS.find((i) => i.id === intentId) ?? null;
  const states = useMemo(() => statesOf(houses ?? []), [houses]);
  const list = useMemo(() => promotedFirst(filterHouses(houses ?? [], { q, intent, state, mode }), promo.highlightOwners), [houses, q, intent, state, mode, promo.highlightOwners]);

  // Quem já entrou tem a descoberta completa, com a mesma busca.
  if (currentUser) {
    const same = new URLSearchParams({ ...(q ? { q } : {}), ...(intentId ? { intencao: intentId } : {}) }).toString();
    return <Navigate to={{ pathname: "/descobrir", search: same }} replace />;
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display font-bold text-2xl sm:text-3xl">Conheça as casas</h1>
        <p className="mt-1 text-sm text-muted-foreground">Veja casas, serviços e rituais sem criar conta. Para conversar, reservar ou pagar, você entra na hora.</p>
      </div>
      <div className="relative">
        <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input className="h-11 rounded-full pl-11" placeholder="Casa, cidade ou o que você procura" aria-label="Buscar casas" value={q} maxLength={80} onChange={(e) => set("q", e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar casas">
        {INTENTS.map((i) => (
          <button key={i.id} type="button" aria-pressed={intentId === i.id} onClick={() => set("intencao", intentId === i.id ? "" : i.id)}
            className={cn("min-h-9 rounded-full border px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", intentId === i.id ? "border-forest bg-forest text-forest-foreground" : "border-border bg-card hover:bg-muted")}>{i.label}</button>
        ))}
        <select aria-label="Como atende" className="min-h-9 max-w-full rounded-full border border-border bg-card px-3 text-xs font-semibold" value={mode} onChange={(e) => set("modo", e.target.value)}>
          <option value="">Presencial e à distância</option>
          <option value="presencial">Presencial</option>
          <option value="distancia">À distância</option>
        </select>
        {states.length > 1 && (
          <select aria-label="Estado" className="min-h-9 max-w-full rounded-full border border-border bg-card px-3 text-xs font-semibold" value={state} onChange={(e) => set("uf", e.target.value)}>
            <option value="">Todos os estados</option>
            {states.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
      </div>

      {houses === null ? <p role="status" className="py-12 text-center text-sm text-muted-foreground">Carregando…</p>
        : failed ? <Card className="p-8 text-center"><p className="text-muted-foreground">Não conseguimos buscar as casas agora.</p><Button variant="outline" className="mt-3" onClick={() => setTick((n) => n + 1)}>Tentar de novo</Button></Card>
        : list.length === 0 ? <Card className="p-8 text-center text-muted-foreground">Nenhuma casa encontrada. Tente outra palavra ou tire os filtros.</Card>
        : (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Casas">
            {list.map((h) => <li key={h.slug}><Tile h={h} promoted={promo.highlightOwners.includes(h.ownerId)} /></li>)}
          </ul>
        )}

      <Card className="p-5 text-center">
        <p className="font-display text-lg font-bold">Tem uma casa espiritual?</p>
        <p className="mt-1 text-sm text-muted-foreground">Crie a página da sua casa e receba pedidos pela plataforma.</p>
        <Link to="/register?tipo=casa" className="mt-3 inline-block"><Button variant="outline">Cadastrar minha casa</Button></Link>
      </Card>
    </div>
  );
}

function Tile({ h, promoted }: { h: ExploreHouse; promoted: boolean }) {
  const next = h.rituals[0], place = [h.city, h.state].filter(Boolean).join(", ");
  return (
    <Link to={`/c/${h.slug}`} className="group block h-full">
      <Card className="h-full overflow-hidden transition-shadow group-hover:shadow-altar group-focus-visible:ring-2 group-focus-visible:ring-ring">
        <div className="relative h-24">
          <img src={h.cover} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
          {promoted && <Badge tone="gold" className="absolute right-2 top-2 backdrop-blur"><Star className="h-3 w-3" /> Em destaque</Badge>}
        </div>
        <div className="px-4 pb-4">
          <div className="relative z-10 -mt-7 w-fit rounded-full bg-card p-1"><Avatar src={h.avatar} name={h.name} size={52} /></div>
          <div className="mt-1 flex items-start gap-1.5"><h2 className="min-w-0 break-words font-display text-lg font-bold leading-snug">{h.name}</h2>{h.verified && <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-primary" aria-label="Casa verificada" />}</div>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />{place || "Local não informado"} · {h.category}</p>
          {h.services.length > 0 && <p className="mt-2 line-clamp-2 text-sm">{h.services.slice(0, 3).join(" · ")}</p>}
          {next && <p className="mt-2 flex items-start gap-1.5 text-sm text-forest"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>{next.title}, {when(next.startsAt)} · {next.priceCents > 0 ? formatCents(next.priceCents) : "gratuito"}</span></p>}
        </div>
      </Card>
    </Link>
  );
}
