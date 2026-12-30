import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card } from "@/components/base";
import { useConfirm } from "@/components/base/Confirm";
import MfaChallenge from "@/components/account/MfaChallenge";
import { usePlatformConfig } from "@/contexts/PlatformConfigContext";
import { supabase } from "@/lib/supabase";
import { abandoned, mfaStep, nextFactorName } from "@/lib/mfaCore.js";

type Factor = { id: string; status: string; friendly_name?: string; factor_type?: string; created_at?: string };
type Enroll = { id: string; qr: string; secret: string };
type Request = { eligible_at: string; status: string };
const fmt = (d: string) => new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Segundo fator (aplicativo autenticador). Obrigatório só para a administração; casas e usuários escolhem. Quem ativa tem o código pedido pelo servidor (aal2) nas ações com dinheiro. */
export default function MfaPanel({ onVerified }: { onVerified?: () => void }) {
  const { access } = usePlatformConfig();
  const confirm = useConfirm();
  const [factors, setFactors] = useState<Factor[]>([]);
  const [aal, setAal] = useState<string | null>(null);
  const [enforced, setEnforced] = useState(false);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState<Request | null>(null);
  const [state, setState] = useState<"carregando" | "pronto" | "erro">("carregando");

  const load = useCallback(async () => {
    if (!supabase) return;
    const [f, a, s] = await Promise.all([supabase.auth.mfa.listFactors(), supabase.auth.mfa.getAuthenticatorAssuranceLevel(), supabase.rpc("my_mfa_status")]);
    // Sem resposta do Auth não dá para saber se já existe aplicativo: melhor dizer isso do que oferecer um cadastro novo por engano.
    if (f.error || a.error) return setState("erro");
    const all = ((f.data?.all ?? []) as Factor[]).filter((x) => x.factor_type !== "phone");
    setFactors(all);
    setAal(a.data?.currentLevel ?? null);
    setEnforced((s.data as { enforced?: boolean } | null)?.enforced === true);
    setState("pronto");
    if (all.some((x) => x.status === "verified")) {
      const { data } = await supabase.from("mfa_recovery_requests").select("eligible_at, status").in("status", ["aberto", "aprovado"]).limit(1);
      setRequest((data?.[0] as Request | undefined) ?? null);
    } else setRequest(null);
  }, []);
  const reload = useCallback(() => load().catch(() => setState("erro")), [load]); // acesso corrompido no aparelho faz a biblioteca lançar em vez de devolver erro
  useEffect(() => { void reload(); }, [reload]);

  const st = mfaStep({ factors, aal, enforced });

  const start = async () => {
    if (!supabase || busy) return;
    setBusy(true);
    // Cadastro começado e abandonado ocupa o nome: sai antes de começar outro.
    for (const id of abandoned(factors)) await supabase.auth.mfa.unenroll({ factorId: id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: "Ilê Conecta", friendlyName: nextFactorName(factors.filter((f) => f.status === "verified")) });
    setBusy(false);
    if (error || !data) return void toast.error("Não foi possível iniciar agora. Tente de novo.");
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };
  const cancelEnroll = async () => {
    const id = enroll?.id;
    setEnroll(null);
    if (supabase && id) await supabase.auth.mfa.unenroll({ factorId: id });
    await load();
  };
  const done = async () => {
    toast.success("Segundo fator confirmado.");
    setEnroll(null);
    await load();
    onVerified?.();
  };
  // Troca de aparelho: cadastra o novo e retira o antigo. O último nunca sai por aqui (a conta ficaria só com a senha).
  const remove = async (f: Factor) => {
    if (!supabase || busy) return;
    if (!(await confirm({ title: `Retirar ${f.friendly_name ?? "este aplicativo"}?`, message: "Os códigos dele deixam de valer nesta conta. Confira antes se o outro aplicativo está funcionando.", confirmLabel: "Retirar", danger: true }))) return;
    setBusy(true);
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    if (!error) await supabase.auth.refreshSession(); // se era o aplicativo usado nesta entrada, o Auth volta a pedir o código
    setBusy(false);
    if (error) return void toast.error("Não foi possível retirar agora. Tente de novo.");
    toast.success("Aplicativo retirado.");
    await load();
    onVerified?.();
  };
  const copy = async (secret: string) => {
    try { await navigator.clipboard.writeText(secret); toast.success("Código copiado."); } catch { toast.error("Não foi possível copiar. Selecione o código e copie."); }
  };
  const requestRecovery = async () => {
    if (!supabase || busy) return;
    setBusy(true);
    const { error } = await supabase.rpc("mfa_recovery_request", { p_note: "Perdi o acesso ao segundo fator" });
    setBusy(false);
    if (error) return void toast.error("Não foi possível enviar agora. Tente de novo.");
    await load();
  };
  const cancelRecovery = async () => {
    if (!supabase || busy) return;
    setBusy(true);
    const { error } = await supabase.rpc("mfa_recovery_cancel");
    setBusy(false);
    if (error) return void toast.error("Não foi possível cancelar agora. Tente de novo.");
    toast.success("Pedido cancelado.");
    await load();
  };

  return (
    <Card className="p-4 text-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">Segundo fator (aplicativo autenticador)</p>
        {state === "pronto" && st.step === "ok" && <Badge className="shrink-0 whitespace-nowrap">Ativo</Badge>}
      </div>
      {state === "carregando" && <p className="text-muted-foreground">Carregando…</p>}
      {state === "erro" && (
        <>
          <p role="alert" className="text-muted-foreground">Não foi possível consultar o segundo fator agora.</p>
          <Button size="sm" variant="outline" onClick={() => { setState("carregando"); void reload(); }}>Tentar de novo</Button>
        </>
      )}
      {state === "pronto" && (
        <>
          {st.step === "enroll" && !enroll && (
            <>
              <p className="text-muted-foreground">{enforced ? "Sua conta precisa do segundo fator para continuar." : "Opcional. Protege o seu dinheiro mesmo que alguém descubra a sua senha: o código é pedido nas ações com dinheiro, não ao entrar."} Use um aplicativo como Google Authenticator, Authy ou 1Password.</p>
              <Button size="sm" onClick={start} disabled={busy}>Ativar segundo fator</Button>
            </>
          )}
          {enroll && (
            <div className="space-y-3">
              <div className="space-y-1">
                <p className="text-muted-foreground"><strong className="text-foreground">Neste mesmo celular:</strong> copie o código abaixo e, no aplicativo autenticador, escolha "Inserir chave de configuração".</p>
                <p className="text-xs break-all">Código de configuração: <span className="font-mono">{enroll.secret}</span></p>
                <Button size="sm" variant="outline" onClick={() => void copy(enroll.secret)}>Copiar código</Button>
              </div>
              <div className="space-y-1">
                <p className="text-muted-foreground"><strong className="text-foreground">Em outro aparelho:</strong> leia o QR code com o aplicativo.</p>
                <img src={enroll.qr} alt="QR code do segundo fator" className="w-40 h-40 bg-white p-1 rounded" />
              </div>
              <p className="text-muted-foreground">Depois, digite os 6 números que o aplicativo mostrar.</p>
              <MfaChallenge factorId={enroll.id} onDone={done} onCancel={() => void cancelEnroll()} />
            </div>
          )}
          {st.step === "challenge" && !enroll && (
            <div className="space-y-2">
              <p className="text-muted-foreground">Digite o código do aplicativo para liberar as ações com dinheiro e da administração nesta sessão.</p>
              <MfaChallenge onDone={done} />
            </div>
          )}
          {st.step === "ok" && !enroll && (
            <ul aria-label="Aplicativos cadastrados" className="divide-y rounded-lg border">
              {factors.filter((f) => f.status === "verified").map((f) => (
                <li key={f.id} className="flex min-h-11 items-center justify-between gap-2 px-3 py-1">
                  <span>{f.friendly_name ?? "Aplicativo"}{f.created_at && <span className="block text-xs text-muted-foreground">Cadastrado em {fmt(f.created_at)}</span>}</span>
                  {st.verified > 1 && <Button size="sm" variant="outline" disabled={busy} aria-label={`Retirar ${f.friendly_name ?? "aplicativo"}`} onClick={() => void remove(f)}>Retirar</Button>}
                </li>
              ))}
            </ul>
          )}
          {st.step === "ok" && st.needSecond && !enroll && (
            <>
              <p className="text-muted-foreground">Cadastre um segundo aplicativo, de preferência em outro aparelho. {access.owner ? "Você é o dono da plataforma: ninguém aqui dentro consegue liberar você se perder o único." : "Se você perder o único, só a recuperação com a administração (24 horas) devolve o acesso."}</p>
              <Button size="sm" variant="outline" onClick={start} disabled={busy}>Adicionar outro aplicativo</Button>
            </>
          )}
          {request ? (
            <div className="rounded-lg border p-3 space-y-2">
              <p className="text-muted-foreground">{request.status === "aprovado" ? "Seu pedido de recuperação foi aprovado e está sendo concluído." : `Pedido de recuperação enviado. A administração só pode liberar a partir de ${fmt(request.eligible_at)}.`} Não foi você, ou encontrou o aplicativo? Cancele.</p>
              <Button size="sm" variant="outline" onClick={cancelRecovery} disabled={busy}>Cancelar pedido</Button>
            </div>
          ) : st.step === "challenge" && (access.owner ? (
            <p className="text-xs text-muted-foreground">Perdeu todos os aplicativos? Como dono da plataforma, a liberação é feita no painel do Supabase, na sua conta de lá.</p>
          ) : (
            <button type="button" onClick={requestRecovery} disabled={busy} className="min-h-11 text-primary font-semibold hover:underline text-left">Perdi meu aplicativo do segundo fator</button>
          ))}
        </>
      )}
    </Card>
  );
}
