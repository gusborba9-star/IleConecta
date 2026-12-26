import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card } from "@/components/base";
import { supabase } from "@/lib/supabase";
import { cleanCode, mfaStep } from "@/lib/mfaCore.js";

type Factor = { id: string; status: string; friendly_name?: string };
type Enroll = { id: string; qr: string; secret: string };

/** Segundo fator (aplicativo autenticador). Obrigatório para administração e para quem recebe pagamentos; o servidor confere o nível (aal2) em cada ação com dinheiro. */
export default function MfaPanel() {
  const [factors, setFactors] = useState<Factor[]>([]);
  const [aal, setAal] = useState<string | null>(null);
  const [enforced, setEnforced] = useState(false);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);

  const load = useCallback(async () => {
    if (!supabase) return;
    const [f, a, s] = await Promise.all([supabase.auth.mfa.listFactors(), supabase.auth.mfa.getAuthenticatorAssuranceLevel(), supabase.rpc("my_mfa_status")]);
    setFactors((f.data?.totp ?? []) as Factor[]);
    setAal(a.data?.currentLevel ?? null);
    setEnforced((s.data as { enforced?: boolean } | null)?.enforced === true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const st = mfaStep({ factors, aal, enforced });
  const verified = factors.filter((f) => f.status === "verified");

  const start = async () => {
    if (!supabase || busy) return;
    setBusy(true);
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Aplicativo ${verified.length + 1}` });
    setBusy(false);
    if (error || !data) return void toast.error("Não foi possível iniciar agora. Tente de novo.");
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };
  const confirm = async (factorId: string) => {
    const c = cleanCode(code);
    if (!supabase || busy) return;
    if (!c) return void toast.error("Digite os 6 números do aplicativo.");
    setBusy(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: c });
    setBusy(false);
    if (error) return void toast.error("Código incorreto ou vencido. Confira o aplicativo e tente de novo.");
    toast.success("Segundo fator confirmado.");
    setEnroll(null); setCode("");
    await supabase.auth.refreshSession();
    await load();
  };
  const requestRecovery = async () => {
    if (!supabase || busy) return;
    setBusy(true);
    const { error } = await supabase.rpc("mfa_recovery_request", { p_note: "Perdi o acesso ao segundo fator" });
    setBusy(false);
    if (error) return void toast.error("Não foi possível enviar agora. Tente de novo.");
    setRecovery(true);
  };

  return (
    <Card className="p-4 text-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">Segundo fator (aplicativo autenticador)</p>
        {st.step === "ok" && <Badge>Ativo</Badge>}
      </div>
      {st.step === "enroll" && !enroll && (
        <>
          <p className="text-muted-foreground">{enforced ? "Sua conta precisa do segundo fator para continuar." : "Recomendado para quem administra a plataforma ou recebe pagamentos."} Use um aplicativo como Google Authenticator, Authy ou 1Password.</p>
          <Button size="sm" onClick={start} disabled={busy}>Ativar segundo fator</Button>
        </>
      )}
      {enroll && (
        <div className="space-y-2">
          <p className="text-muted-foreground">Leia o QR code no aplicativo e digite o código de 6 números.</p>
          <img src={enroll.qr} alt="QR code do segundo fator" className="w-40 h-40 bg-white p-1 rounded" />
          <p className="text-xs text-muted-foreground break-all">Sem câmera? Código de configuração: <span className="font-mono">{enroll.secret}</span></p>
          <input aria-label="Código de 6 números" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="border rounded px-3 py-2 w-40 tracking-widest" placeholder="000000" />
          <div className="flex gap-2"><Button size="sm" onClick={() => confirm(enroll.id)} disabled={busy}>Confirmar</Button><Button size="sm" variant="outline" onClick={() => { setEnroll(null); setCode(""); }}>Cancelar</Button></div>
        </div>
      )}
      {st.step === "challenge" && !enroll && (
        <div className="space-y-2">
          <p className="text-muted-foreground">Digite o código do aplicativo para liberar as ações com dinheiro e da administração nesta sessão.</p>
          <input aria-label="Código de 6 números" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="border rounded px-3 py-2 w-40 tracking-widest" placeholder="000000" />
          <div><Button size="sm" onClick={() => confirm(verified[0].id)} disabled={busy}>Confirmar</Button></div>
        </div>
      )}
      {st.step === "ok" && st.needSecond && !enroll && (
        <>
          <p className="text-muted-foreground">Cadastre um segundo aplicativo ou aparelho. Se você perder o único, só a recuperação com a administração (24 horas) devolve o acesso.</p>
          <Button size="sm" variant="outline" onClick={start} disabled={busy}>Adicionar outro aplicativo</Button>
        </>
      )}
      {!recovery ? (
        <button type="button" onClick={requestRecovery} disabled={busy} className="text-primary font-semibold hover:underline text-left">Perdi meu aplicativo do segundo fator</button>
      ) : (
        <p className="text-muted-foreground">Pedido enviado. A administração libera em até 24 horas; você será avisado aqui no app.</p>
      )}
    </Card>
  );
}
