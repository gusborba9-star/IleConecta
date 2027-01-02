import { useSearchParams } from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card } from "@/components/base";
import { paymentsEnabledFor } from "@/lib/consents";
import { useTermsRenewal } from "@/hooks/useTermsRenewal";
import { fetchAccountStatus, startOnboarding, type AccountStatus } from "@/lib/payments";

interface Props { ownerId: string; termsOk: boolean; /** Plano Grátis: sem a conta de recebimento a casa não publica serviço ou ritual com valor. */ required?: boolean; /** Início da casa: só mostra o cartão enquanto falta cadastrar (depois, fica em Recebimentos). */ hideWhenReady?: boolean; /** Tela Recebimentos: se os pagamentos ainda não foram liberados para a casa, explica em vez de ficar vazia. */ explainWhenOff?: boolean }

/** Cadastro de recebimento da casa no Stripe. Só aparece quando os pagamentos estão liberados para esta casa. */
export default function PaymentAccountCard({ ownerId, termsOk, required = false, hideWhenReady = false, explainWhenOff = false }: Props) {
  const [on, setOn] = useState(false);
  const [checked, setChecked] = useState(false);
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const terms = useTermsRenewal(ownerId, "termos_casa", "Para cadastrar o seu recebimento, aceite os Termos de Uso da Casa.");

  const refresh = useCallback(async () => {
    const s = await fetchAccountStatus();
    if (typeof s === "string") toast.error(s);
    else setStatus(s);
  }, []);

  useEffect(() => {
    let alive = true;
    void paymentsEnabledFor(ownerId).then((v) => {
      if (!alive) return;
      setOn(v);
      setChecked(true);
      if (v) void refresh();
    });
    return () => {
      alive = false;
    };
  }, [ownerId, refresh]);

  // `?foco=recebimento`: vem da central de pendências; só leva o cartão para a vista.
  const [params] = useSearchParams();
  const focused = params.get("foco") === "recebimento";
  useEffect(() => {
    if (focused && on) document.getElementById("recebimento")?.scrollIntoView({ block: "center" });
  }, [focused, on]);

  if (!on) return explainWhenOff && checked ? <Card className="p-5"><h2 className="font-display font-bold text-lg">Recebimento pela plataforma</h2><p className="mt-1 text-sm text-muted-foreground">Os pagamentos pela plataforma ainda não foram liberados para a sua casa. Quando forem, o cadastro da conta de recebimento aparece aqui.</p></Card> : null;

  const go = async () => {
    setBusy(true);
    // Só confere de novo quando a tela não achou o aceite: se ele existe, segue direto; se falta, a janela abre aqui mesmo.
    if (!termsOk && !(await terms.ensure())) return setBusy(false);
    const error = await startOnboarding();
    if (error) {
      setBusy(false);
      toast.error(error);
    }
  };

  const ready = status?.chargesEnabled;
  if (hideWhenReady && (status === null || ready)) return null;
  return (
    <div id="recebimento" data-focused={focused ? "true" : undefined} className={focused ? "rounded-2xl ring-2 ring-gold/60" : undefined}>
    <Card className="p-5 border-gold/50">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display font-bold text-lg">Recebimento pela plataforma</h2>
        {status && (ready ? <Badge tone="forest">Ativo</Badge> : <Badge tone="gold">{status.registered ? "Cadastro em andamento" : "Não cadastrado"}</Badge>)}
      </div>
      <p className="text-sm text-muted-foreground mt-1">
        {ready
          ? "Você já pode vender rituais e serviços pela plataforma. O valor pago cai direto na sua conta Stripe, já sem a comissão da plataforma."
          : "Para vender pela plataforma, cadastre a sua conta de recebimento no Stripe (dados e conta bancária). O dinheiro vai direto para você; a plataforma só retém a comissão."}
      </p>
      {required && !ready && <p className="text-sm font-medium mt-2">No plano Grátis, ative a sua conta de pagamento antes de publicar serviços ou rituais com valor.</p>}
      {!ready && <Button className="mt-3" disabled={busy} onClick={() => void go()}>{busy ? "Abrindo…" : status?.registered ? "Continuar cadastro" : "Cadastrar recebimento"}</Button>}
      {status?.registered && !ready && <Button className="mt-3 ml-2" variant="outline" onClick={() => void refresh()}>Atualizar situação</Button>}
    </Card>
    {terms.modal}
    </div>
  );
}
