import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useApp } from "@/contexts/AppContext";
import { Avatar, Badge, Card, Input } from "@/components/base";
import { CheckCircle2, Compass, MapPin, Search, Star, TrendingUp } from "lucide-react";
import { INTENTS, intentOf, matchesIntent } from "@/lib/intentsCore.js";
import { sameCity } from "@/lib/postCategoryCore.js";
import { usePlace } from "@/lib/placeNow";
import PlaceNow from "@/components/profile/PlaceNow";
import { fetchRitualCatalog, type CatalogRitual } from "@/lib/rituals";
import { cn, isPromotionActive } from "@/lib/utils";
import type { HouseUser } from "@/types";
import LocationPrompt from "@/components/profile/LocationPrompt";
import RitualCard from "@/components/feed/RitualCard";
import { matchesDemoSearch } from "@/lib/demoState";
import { fetchExplore } from "@/lib/explore";
import { statesOf, type ExploreHouse } from "@/lib/exploreCore";
import { fetchFeatured } from "@/lib/referral";
import { usePromoRanking } from "@/lib/usePromoRanking";
import PromoTrack from "@/components/promo/PromoTrack";
import BoostedServices from "@/components/promo/BoostedServices";

export default function Discover() {
  const { users, rituals, isRemoteAuth, currentUser } = useApp();
  // Destaque ganho no Indique e ganhe (id da casa -> fim do prêmio).
  const [featured, setFeatured] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!isRemoteAuth) return;
    let alive = true;
    void fetchFeatured().then((f) => alive && setFeatured(f));
    return () => {
      alive = false;
    };
  }, [isRemoteAuth]);
  const promo = usePromoRanking(isRemoteAuth);
  const [searchParams, setSearchParams] = useSearchParams();
  const houses = users.filter((u): u is HouseUser => u.type === "commercial");
  const [q, setQ] = useState(() => searchParams.get("q") ?? "");
  // Filtro rápido: uma intenção (o que a pessoa procura) ou "Na minha cidade" (compara só a cidade do perfil; não calcula distância). Sem lista de tradições.
  const chip = searchParams.get("cidade") === "1" || searchParams.get("perto") === "1" ? "cidade" : INTENTS.find((i) => i.id === searchParams.get("intencao"))?.id ?? "";
  const onlyVerified = searchParams.get("verificada") === "1";
  const onlyRated = searchParams.get("nota") === "1";
  const setParam = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    next.delete("perto");
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    setSearchParams(next, { replace: true });
  };
  const setChip = (id: string) => setParam({ cidade: id === "cidade" ? "1" : null, intencao: id && id !== "cidade" ? id : null });
  const viewerCity = usePlace().city;

  // Só o texto do endereço mexe na busca: tocar num filtro não pode apagar o que a pessoa digitou.
  const urlQ = searchParams.get("q") ?? "";
  useEffect(() => setQ(urlQ), [urlQ]);

  // Rituais publicados entram na busca por intenção ("trabalho de amor" acha a casa que o oferece).
  const [real, setReal] = useState<CatalogRitual[]>([]);
  useEffect(() => {
    if (!isRemoteAuth) return;
    let alive = true;
    void fetchRitualCatalog().then((c) => alive && setReal(c.items));
    return () => { alive = false; };
  }, [isRemoteAuth]);

  // Serviços e forma de atender de cada casa: a busca acha pelo que ela oferece, não só pelo nome.
  const [offer, setOffer] = useState<Map<string, ExploreHouse>>(new Map());
  useEffect(() => {
    if (!isRemoteAuth) return;
    let alive = true;
    void fetchExplore().then((r) => alive && setOffer(new Map(r.houses.map((h) => [h.ownerId, h]))));
    return () => { alive = false; };
  }, [isRemoteAuth]);
  const uf = searchParams.get("uf") ?? "", mode = searchParams.get("modo") ?? "";
  const states = useMemo(() => statesOf([...offer.values()]), [offer]);

  const chipIntent = INTENTS.find((i) => i.id === chip);
  const textIntent = useMemo(() => intentOf(q), [q]);
  const filtered = useMemo(() => {
    return houses.filter((h) => {
      if (onlyVerified && !h.verified) return false;
      if (onlyRated && !(h.rating >= 4)) return false;
      if (uf && h.state !== uf) return false;
      if (mode && !(offer.get(h.id)?.modes ?? []).includes(mode)) return false;
      const sells = offer.get(h.id)?.services ?? [];
      if (chip === "cidade" && !sameCity(h.city, viewerCity)) return false;
      // o filtro tocado e o texto digitado valem juntos
      const wanted = [chipIntent, textIntent].filter((i) => !!i);
      if (wanted.length) {
        const own = rituals.filter((r) => r.houseId === h.id).flatMap((r) => [r.title, r.description]);
        const pub = real.filter((r) => r.ownerId === h.id).flatMap((r) => [r.title, r.description]);
        const texts = [h.name, h.category, h.bio, ...h.tags, ...own, ...pub, ...sells];
        if (!wanted.every((i) => matchesIntent(i, texts))) return false;
      }
      if (!textIntent && q && !matchesDemoSearch(q, [h.name, h.city, h.state, h.category, h.bio, ...h.tags, ...sells, ...real.filter((r) => r.ownerId === h.id).map((r) => r.title)])) return false;
      return true;
    });
  }, [houses, chip, chipIntent, textIntent, q, rituals, real, viewerCity, onlyVerified, onlyRated, offer, uf, mode]);

  // Verificada e nota só aparecem quando separam casas (ou já estão ligadas); a contagem considera o resto dos filtros.
  const flagCount = (on: boolean, pred: (h: HouseUser) => boolean) => {
    const base = houses.filter((h) => (chip !== "cidade" || sameCity(h.city, viewerCity)));
    const yes = base.filter(pred).length;
    return { yes, show: on || (yes > 0 && yes < base.length) };
  };
  const verFlag = flagCount(onlyVerified, (h) => h.verified);
  const rateFlag = flagCount(onlyRated, (h) => h.rating >= 4);

  const matchingRituals = q.trim()
    ? rituals.filter((ritual) => {
        const house = users.find((user) => user.id === ritual.houseId);
        const houseCategory = house?.type === "commercial" ? house.category : "";
        return matchesDemoSearch(q, [ritual.title, ritual.description, ritual.category, house?.name, houseCategory]);
      })
    : [];

  const paidUp = (h: HouseUser) => promo.highlightOwners.includes(h.id);
  const isUp = (h: HouseUser) => isPromotionActive(h.boost?.expiresAt) || Boolean(featured[h.id]) || paidUp(h);
  // Quem contratou destaque aparece primeiro, revezando a ordem a cada visita.
  const promoted = filtered.filter(isUp).sort((a, b) => (promo.highlightOwners.indexOf(a.id) + 1 || 999) - (promo.highlightOwners.indexOf(b.id) + 1 || 999));
  // Fora do pago, quem é da sua cidade vem antes; o resto segue a ordem normal.
  const rest = filtered.filter((h) => !isUp(h)).sort((a, b) => Number(sameCity(b.city, viewerCity)) - Number(sameCity(a.city, viewerCity)));

  return (
    <div className="space-y-4 pb-16 lg:pb-4">
      <Card className="page-hero relative overflow-hidden p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Compass className="h-5 w-5 text-forest" aria-hidden />
          <h1 className="font-display font-bold text-xl sm:text-2xl">Descobrir casas</h1>
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">Busque pelo que você precisa e fale com a casa certa.</p>
        <div className="relative mt-3">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="h-11 rounded-full bg-muted pl-11 border-transparent" placeholder="Casa, cidade ou o que você procura" aria-label="Buscar casas" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="scroll-x -mx-1 mt-3 flex gap-1.5 px-1 pb-0.5 whitespace-nowrap" role="group" aria-label="Filtrar casas">
          {[{ id: "cidade", label: "Na minha cidade" }, ...INTENTS].map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={chip === t.id}
              onClick={() => setChip(chip === t.id ? "" : t.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1 min-h-9 px-3.5 rounded-full text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                chip === t.id ? "bg-forest text-forest-foreground border-forest shadow-card" : "border-border bg-card hover:bg-muted"
              )}
            >
              {t.id === "cidade" && <MapPin className="h-3.5 w-3.5" aria-hidden />}{t.label}
            </button>
          ))}
          {verFlag.show && (
            <button type="button" aria-pressed={onlyVerified} onClick={() => setParam({ verificada: onlyVerified ? null : "1" })}
              className={cn("inline-flex shrink-0 items-center gap-1 min-h-9 px-3.5 rounded-full text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", onlyVerified ? "bg-forest text-forest-foreground border-forest shadow-card" : "border-border bg-card hover:bg-muted")}>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />Verificadas
            </button>
          )}
          {rateFlag.show && (
            <button type="button" aria-pressed={onlyRated} onClick={() => setParam({ nota: onlyRated ? null : "1" })}
              className={cn("inline-flex shrink-0 items-center gap-1 min-h-9 px-3.5 rounded-full text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", onlyRated ? "bg-forest text-forest-foreground border-forest shadow-card" : "border-border bg-card hover:bg-muted")}>
              <Star className="h-3.5 w-3.5" aria-hidden />Nota 4+
            </button>
          )}
        </div>
        {isRemoteAuth && (
          <div className="mt-2 flex flex-wrap gap-2">
            <select aria-label="Como atende" className="min-h-9 max-w-full rounded-full border border-border bg-card px-3 text-xs font-semibold" value={mode} onChange={(e) => setParam({ modo: e.target.value || null })}>
              <option value="">Presencial e à distância</option><option value="presencial">Presencial</option><option value="distancia">À distância</option>
            </select>
            {states.length > 1 && (
              <select aria-label="Estado" className="min-h-9 max-w-full rounded-full border border-border bg-card px-3 text-xs font-semibold" value={uf} onChange={(e) => setParam({ uf: e.target.value || null })}>
                <option value="">Todos os estados</option>{states.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
          </div>
        )}
      </Card>

      {currentUser?.type === "personal" && <LocationPrompt context={chip === "cidade" ? "inline" : "home"} />}
      {currentUser?.type === "personal" && <PlaceNow />}

      {isRemoteAuth && <BoostedServices boosted={promo.boosted} />}

      {promoted.length > 0 && (
        <section>
          <div className="flex items-center gap-2 mb-2">
            <TrendingUp className="h-4 w-4 text-primary" />
            <h2 className="font-display font-bold text-lg">Impulsionadas e em destaque</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {promoted.map((h) => (
              <PromoTrack key={h.id} promoId={promo.idByOwner.get(h.id)}>
                <HouseTile h={h} featured={Boolean(featured[h.id]) || paidUp(h)} />
              </PromoTrack>
            ))}
          </div>
        </section>
      )}

      {q.trim() && matchingRituals.length > 0 && (
        <section>
          <h2 className="font-display font-bold text-lg mb-2">Rituais relacionados</h2>
          <div className="space-y-3">
            {matchingRituals.map((ritual) => <RitualCard key={ritual.id} ritual={ritual} />)}
          </div>
        </section>
      )}

      <section>
        <h2 className="font-display font-bold text-lg mb-2">Casas da comunidade <span className="text-sm font-normal text-muted-foreground">· {rest.length}</span></h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rest.map((h) => (
            <HouseTile key={h.id} h={h} featured={Boolean(featured[h.id])} />
          ))}
          {filtered.length === 0 && !q.trim() && (
            <Card className="p-8 text-center md:col-span-2">
              <p className="text-muted-foreground">{chip === "cidade" && !viewerCity ? "Informe sua cidade para ver as casas da sua cidade." : chip === "cidade" ? "Ainda não há casas na sua cidade. Veja todas as casas." : "Nenhuma casa encontrada."}</p>
              {(chip || onlyVerified || onlyRated || uf || mode) && <button type="button" className="mt-2 min-h-11 text-sm font-semibold text-primary hover:underline" onClick={() => setParam({ cidade: null, intencao: null, verificada: null, nota: null, uf: null, modo: null })}>Ver todas as casas</button>}
            </Card>
          )}
        </div>
      </section>

      {q.trim() && filtered.length === 0 && matchingRituals.length === 0 && (
        <Card className="p-8 text-center text-muted-foreground">Nenhuma casa ou ritual encontrado para “{q.trim()}”.</Card>
      )}
    </div>
  );
}

function HouseTile({ h, featured = false }: { h: HouseUser; featured?: boolean }) {
  const activeBoost = isPromotionActive(h.boost?.expiresAt) ? h.boost : undefined;
  const place = [h.city, h.state].filter(Boolean).join(", ");

  return (
    <Link to={`/casa/${h.id}`} className="block group">
      <Card className="lift overflow-hidden transition-shadow group-hover:shadow-altar group-focus-visible:ring-2 group-focus-visible:ring-ring">
        <div className="relative h-28 sm:h-32">
          <img src={h.cover} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-forest/55 via-transparent to-transparent" />
          {activeBoost ? (
            <Badge tone="gold" className="absolute top-2 right-2 backdrop-blur">
              <TrendingUp className="h-3 w-3" /> {activeBoost.level}
            </Badge>
          ) : featured && (
            <Badge tone="gold" className="absolute top-2 right-2 backdrop-blur">
              <Star className="h-3 w-3" /> Em destaque
            </Badge>
          )}
        </div>
        <div className="px-4 pb-4">
          {/* A foto de perfil sobe sobre a capa: precisa ficar numa camada acima dela. */}
          <div className="flex items-end justify-between gap-3 -mt-9">
            <div className="relative z-10 flex w-fit rounded-full p-1 bg-card shadow-card ring-1 ring-gold/60 shrink-0 [&>*]:block [&_img]:block">
              <Avatar src={h.avatar} name={h.name} size={68} />
            </div>
            {h.rating > 0 && (
              <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold">
                <Star className="h-3.5 w-3.5 text-gold fill-gold" /> {h.rating.toFixed(1)}
              </span>
            )}
          </div>
          <div className="mt-2.5 flex items-start gap-1.5">
            <div className="min-w-0 font-display font-bold text-lg leading-snug line-clamp-2 break-words">{h.name}</div>
            {h.verified && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" aria-label="Casa verificada" />}
          </div>
          <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{place || "Local não informado"}</span>
          </div>
          {h.category && (
            <div className="mt-2.5">
              <Badge tone="forest">{h.category}</Badge>
            </div>
          )}
          {h.bio && <p className="mt-2.5 text-sm text-muted-foreground line-clamp-2">{h.bio}</p>}
        </div>
      </Card>
    </Link>
  );
}
