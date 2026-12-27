import FirstStepsCard from "@/components/house/FirstStepsCard";
import HousePendingCard from "@/components/house/HousePendingCard";
import UpcomingMeetingCard from "@/components/video/UpcomingMeetingCard";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Bot, CalendarDays, ImagePlus, MessagesSquare, Contact, Crown, Landmark, Megaphone, Pencil, Plus, Sparkles, Star, TrendingUp, Users, UsersRound } from "lucide-react";
import { Card } from "@/components/base";
import { useApp } from "@/contexts/AppContext";
import AssistantReportCard from "@/components/house/AssistantReportCard";
import QuietHoursCard from "@/components/house/QuietHoursCard";
import SocialNoticesCard from "@/components/house/SocialNoticesCard";
import DiscreetModeCard from "@/components/profile/DiscreetModeCard";
import ReferralCard from "@/components/house/ReferralCard";
import HouseKpis from "@/components/house/HouseKpis";
import HouseIndicatorsCard from "@/components/house/HouseIndicatorsCard";
import PromoList from "@/components/promo/PromoList";
import PlanUpsellModal from "@/components/house/PlanUpsellModal";
import ShareHouseCard from "@/components/house/ShareHouseCard";
import BillingAlertCard from "@/components/house/BillingAlertCard";
import PaymentAccountCard from "@/components/payments/PaymentAccountCard";
import ToolTile, { type ToolTone } from "@/components/panel/ToolTile";
import Collapse from "@/components/panel/Collapse";
import { useHouseBadges } from "@/lib/useHouseBadges";
import { fetchHouseTermsAccepted } from "@/lib/consents";
import { fetchMembersOverview } from "@/lib/members";
import { usePlatformConfig } from "@/contexts/PlatformConfigContext";
import { isFeatureOn } from "@/lib/platformConfig";
import { useOwnerPlan } from "@/lib/housePlan";
import { fetchCredits } from "@/lib/aiCredits";
import type { Credits } from "@/lib/aiCreditsCore";
import { minPlanFor, type CapFlagKey, type CapNumberKey } from "@/lib/planMatrixCore";
import { FREE_PLAN_NAME, HOUSE_PLAN_IDS } from "@/lib/platformConfigCore";
import type { LucideIcon } from "lucide-react";
import type { HouseUser } from "@/types";

interface Tool {
  icon: LucideIcon;
  title: string;
  tone: ToolTone;
  to: string;
  badge?: number;
  /** Ferramenta de plano: se o plano atual não inclui, o toque abre o aviso do plano. */
  needs?: CapFlagKey | CapNumberKey;
  /** Fica sozinha na última linha (fora dos grupos de cor). */
  last?: boolean;
  /** Assistente: bloqueada no plano sem franquia enquanto não houver pacote de respostas. */
  assistant?: boolean;
  about?: string;
}

/**
 * Página inicial da conta de casa: o que precisa de você agora e as ferramentas, uma por atalho.
 * Cada ferramenta tem a sua tela; o que é configuração fica em seções recolhidas no fim.
 * Cores dos anéis: verde = pessoas e gestão, terracota = comunicação e eventos, ouro = receita e alcance, noite = assistente.
 */
export default function HouseHome() {
  const { currentUser, isRemoteAuth } = useApp();
  const nav = useNavigate();
  const house = currentUser?.type === "commercial" ? (currentUser as HouseUser) : null;
  const [termsOk, setTermsOk] = useState(true);
  const [upsell, setUpsell] = useState<{ title: string; about: string; planName: string; to: string; note?: string; buyLabel?: string } | null>(null);
  // Assistente: no plano sem franquia só opera com pacote de respostas comprado.
  const [credits, setCredits] = useState<Credits | null | undefined>(undefined);
  const houseId = house?.id;
  const { config } = usePlatformConfig();
  const { plan } = useOwnerPlan(house?.id);
  const badges = useHouseBadges(isRemoteAuth && Boolean(houseId));
  const waiting = badges.mensagens + badges.pedidos + badges.membros + badges.faturas;
  const [params] = useSearchParams();
  const focusReceipt = params.get("foco") === "recebimento";

  useEffect(() => {
    if (!isRemoteAuth || !houseId) return;
    let alive = true;
    void fetchHouseTermsAccepted(houseId).then((ok) => alive && setTermsOk(ok));
    return () => {
      alive = false;
    };
  }, [isRemoteAuth, houseId]);

  useEffect(() => {
    if (!isRemoteAuth || !houseId) return;
    let alive = true;
    void fetchCredits().then((c) => alive && setCredits(c));
    return () => { alive = false; };
  }, [isRemoteAuth, houseId]);

  if (!house) return null;
  // Link antigo da central de pendências (`/?foco=recebimento`): leva para a tela de recebimentos.
  if (focusReceipt && isRemoteAuth) return <Navigate to="/recebimentos?foco=recebimento" replace />;

  const tools: Tool[] = [
    ...(isRemoteAuth ? [{ icon: Users, title: "Membros", tone: "verde" as const, to: "/painel/membros", badge: badges.membros, needs: "members_area" as CapFlagKey, about: "Controle mensalidades, vencimentos e avisos de cobrança dos membros da sua casa em um só lugar." }] : []),
    ...(isRemoteAuth ? [{ icon: Contact, title: "Pessoas", tone: "verde" as const, to: "/pessoas" }] : []),
    { icon: Plus, title: "Novo serviço", tone: "verde", to: `/casa/${house.id}?aba=servicos&novo=1` },
    { icon: Sparkles, title: "Novo ritual", tone: "terra", to: `/casa/${house.id}?aba=rituais&novo=1` },
    { icon: MessagesSquare, title: "Comunidade", tone: "terra", to: "/comunidade" },
    ...(isRemoteAuth && isFeatureOn(config, "reviews", house.id) ? [{ icon: Star, title: "Avaliações", tone: "ouro" as const, to: `/casa/${house.id}?aba=avaliacoes` }] : []),
    { icon: TrendingUp, title: "Crescer", tone: "ouro", to: "/impulsionar" },
    ...(isRemoteAuth ? [{ icon: Crown, title: "Planos", tone: "ouro" as const, to: "/planos", badge: badges.faturas }] : []),
    ...(isRemoteAuth ? [{ icon: Landmark, title: "Recebimentos", tone: "ouro" as const, to: "/recebimentos" }] : []),
    ...(isRemoteAuth ? [{ icon: Megaphone, title: "Divulgação", tone: "terra" as const, to: "/divulgacao", needs: "campaign_links" as CapNumberKey, about: "Crie links próprios por rede social, cartões para postar e respostas rápidas, e veja de onde vêm as visitas." }] : []),
    ...(isRemoteAuth ? [{ icon: UsersRound, title: "Equipe", tone: "verde" as const, to: "/equipe", needs: "included_seats" as CapNumberKey, about: "Convide quem ajuda a atender a casa e escolha o que cada pessoa pode ver." }] : []),
    { icon: Bot, title: "Assistente", tone: "noite", to: "/perfil", assistant: true, about: "Atende seus clientes no chat, orienta e vende pela plataforma, com o que você configurar." },
    { icon: Pencil, title: "Editar página", tone: "verde", to: `/casa/${house.id}?editar=1`, last: true },
  ];

  // Ferramenta de plano acima do atual: selo discreto com o plano que a inclui (continua clicável; o aviso explica).
  const planTag = (t: Tool): string | null => {
    if (t.assistant) {
      const caps = plan ? config.plan_matrix.caps[plan] : null;
      if (!caps || caps.assistant_replies > 0 || credits === undefined || (credits?.balance ?? 0) > 0) return null;
      return config.pricing.plans.base.name;
    }
    if (!t.needs || !plan) return null;
    const min = minPlanFor(config.plan_matrix, t.needs);
    if (!min || HOUSE_PLAN_IDS.indexOf(plan) >= HOUSE_PLAN_IDS.indexOf(min)) return null;
    return min === "gratis" ? FREE_PLAN_NAME : config.pricing.plans[min].name;
  };

  return (
    <div className="space-y-4 pb-16 lg:pb-4">
      {isRemoteAuth && <BillingAlertCard />}
      <Card className="p-5">
        <div className="text-xs font-bold uppercase tracking-[0.14em] text-primary">Painel da casa</div>
        <h1 className="mt-1 break-words font-display text-2xl font-bold sm:text-3xl">Olá, {house.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{waiting > 0 ? `${waiting} ${waiting === 1 ? "assunto espera" : "assuntos esperam"} por você.` : "Tudo em dia por aqui."}</p>
        <div role="group" aria-label="Publicar agora" className="mt-4 grid grid-cols-3 gap-2">
          {([
            { label: "Gira", to: "/comunidade?novo=gira", Icon: CalendarDays },
            { label: "Aviso", to: "/comunidade?novo=aviso", Icon: Megaphone },
            { label: "Foto", to: "/comunidade?novo=foto", Icon: ImagePlus },
          ] as const).map(({ label, to, Icon }) => (
            <Link key={label} to={to} className="flex min-h-11 items-center justify-center gap-2 rounded-full border border-border text-sm font-semibold transition hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <Icon className="h-4 w-4 text-primary" aria-hidden /> {label}
            </Link>
          ))}
        </div>
        <Link to={`/casa/${house.id}`} className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">Ver minha página</Link>
      </Card>

      {isRemoteAuth && plan && <FirstStepsCard ownerId={house.id} assistantReplies={config.plan_matrix.caps[plan]?.assistant_replies ?? 0} />}

      {isRemoteAuth && <UpcomingMeetingCard />}

      {isRemoteAuth && <HousePendingCard collapsible />}

      {isRemoteAuth && <HouseKpis ownerId={house.id} />}

      {/* Só aparece enquanto falta cadastrar o recebimento; depois que está ativo, a casa o encontra em Recebimentos. */}
      {isRemoteAuth && <PaymentAccountCard ownerId={house.id} termsOk={termsOk} required={plan === "gratis"} hideWhenReady />}

      <section aria-labelledby="ferramentas" className="space-y-2">
        <h2 id="ferramentas" className="px-1 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Ferramentas</h2>
        {/* Uma linha por cor: dourados, verdes, vermelhos e roxo no fim; "Editar página" sozinha por último. */}
        <div className="space-y-2 lg:max-w-2xl">
          {[
            tools.filter((t) => t.tone === "ouro"),
            tools.filter((t) => t.tone === "verde" && !t.last),
            tools.filter((t) => t.tone === "terra" || t.tone === "noite"),
            tools.filter((t) => t.last),
          ].filter((row) => row.length > 0).map((row) => (
            <div key={row[0].title} className="grid grid-cols-4 gap-x-1">
              {row.map((t) => {
                const pn = planTag(t);
                return pn && t.about
                  ? <ToolTile key={t.title} icon={t.icon} label={t.title} tone={t.tone} note={`Plano ${pn}`} onClick={() => setUpsell({ title: t.title, about: t.about!, planName: pn, to: t.to, ...(t.assistant ? { note: `Assistente com franquia de respostas a partir do plano ${pn}. Para operar a assistente no plano atual, adquira um pacote de respostas.`, buyLabel: "Comprar pacote de respostas" } : {}) })} />
                  : <ToolTile key={t.title} icon={t.icon} label={t.title} tone={t.tone} to={t.to} badge={t.badge} />;
              })}
            </div>
          ))}
        </div>
      </section>

      {isRemoteAuth && (
        <Collapse id="casa-indicadores" title="Indicadores da casa" hint="atendimento, vendas, rituais e clientes">
          <HouseIndicatorsCard hideTitle />
        </Collapse>
      )}
      {isRemoteAuth && <PromoList title="Destaque e impulsionamento em andamento" />}

      <PlanUpsellModal
        tool={upsell}
        planName={upsell?.planName ?? ""}
        onClose={() => setUpsell(null)}
        onPlans={() => { setUpsell(null); nav("/planos?aba=mudar"); }}
        onBuy={() => { setUpsell(null); nav("/planos?aba=meu#creditos"); }}
        onHow={() => { const go = upsell?.to; setUpsell(null); if (go) nav(go); }}
      />

      <Collapse id="casa-divulgar" title="Divulgar a casa" hint="compartilhar e indicar">
        <ShareHouseCard />
        <ReferralCard />
      </Collapse>
      <Collapse id="casa-assistente" title="Assistente" hint="relatório dos atendimentos">
        <AssistantReportCard />
      </Collapse>
      <Collapse id="casa-preferencias" title="Preferências" hint="horário de silêncio, modo discreto, avisos">
        <SocialNoticesCard />
        <QuietHoursCard />
        <DiscreetModeCard />
      </Collapse>
    </div>
  );
}
