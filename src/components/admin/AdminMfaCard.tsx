import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card } from "@/components/base";
import { useConfirm } from "@/components/base/Confirm";
import MfaPanel from "@/components/account/MfaPanel";
import { MIN_FACTORS } from "@/lib/mfaCore.js";
import { supabase } from "@/lib/supabase";

type Row = { id: string; name: string | null; kind: "casa" | "pessoa"; status: "aberto" | "aprovado"; requested_at: string; eligible_at: string; mine: boolean };
type State = { enforced: boolean; aal2: boolean; apps: number };
const fmt = (d: string) => new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Segundo fator da plataforma: ligar a exigência e liberar quem perdeu o aplicativo. Só o dono; o banco confere tudo de novo. */
export default function AdminMfaCard() {
  const confirm = useConfirm();
  const [st, setSt] = useState<State | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    if (!supabase) return;
    const [s, f, l] = await Promise.all([supabase.rpc("my_mfa_status"), supabase.auth.mfa.listFactors(), supabase.rpc("admin_mfa_recovery_list")]);
    setFailed(Boolean(s.error || f.error || l.error));
    const d = s.data as { enforced?: boolean; aal2?: boolean } | null;
    if (!s.error && !f.error) setSt({ enforced: d?.enforced === true, aal2: d?.aal2 === true, apps: f.data?.totp?.length ?? 0 });
    if (!l.error) setRows((l.data as Row[] | null) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggle = async () => {
    if (!supabase || !st || busy) return;
    const on = !st.enforced;
    const ok = await confirm(on
      ? { title: "Exigir o segundo fator?", message: `Toda a administração passa a precisar do código do aplicativo para abrir o painel. Casas e usuários não são obrigados: para eles continua opcional.${st.apps < MIN_FACTORS ? " Atenção: você tem só um aplicativo cadastrado. Se perder esse aparelho, só entra de novo pelo painel do Supabase." : ""}`, confirmLabel: "Exigir" }
      : { title: "Deixar de exigir o segundo fator?", message: "O painel volta a depender só da senha.", confirmLabel: "Deixar de exigir", danger: true });
    if (!ok) return;
    setBusy("chave");
    const { error } = await supabase.rpc("admin_set_mfa_enforcement", { p_on: on });
    setBusy("");
    if (error) return void toast.error(/mfa_required/.test(error.message) ? "Confirme o seu segundo fator antes." : "Não foi possível mudar agora. Tente de novo.");
    toast.success(on ? "O segundo fator passou a ser exigido." : "O segundo fator deixou de ser exigido.");
    await load();
  };

  // Retira os aplicativos antigos no serviço de login e fecha o pedido. Repetir é seguro.
  const execute = async (id: string) => {
    if (!supabase) return false;
    const { error } = await supabase.functions.invoke("support-admin", { body: { action: "mfa_recovery_execute", request_id: id } });
    return !error;
  };
  const decide = async (r: Row, approve: boolean) => {
    if (!supabase || busy) return;
    const who = r.name ?? "esta conta";
    if (approve && !(await confirm({ title: `Liberar ${who}?`, message: "Os aplicativos cadastrados por essa conta serão retirados, e ela cadastra outro na próxima entrada. Só libere se você confirmou com a pessoa, por outro canal, que o pedido é dela.", confirmLabel: "Liberar", danger: true }))) return;
    setBusy(r.id);
    if (r.status === "aberto") {
      const { error } = await supabase.rpc("admin_mfa_recovery_decide", { p_id: r.id, p_approve: approve });
      if (error) { setBusy(""); return void toast.error(/24 horas/.test(error.message) ? error.message : /mfa_required/.test(error.message) ? "Confirme o seu segundo fator antes." : "Não foi possível decidir agora. Tente de novo."); }
    }
    const done = approve ? await execute(r.id) : true;
    setBusy("");
    if (done) toast.success(approve ? "Conta liberada." : "Pedido recusado.");
    else toast.error("Aprovado, mas faltou retirar os aplicativos. Toque em Concluir para tentar de novo.");
    await load();
  };

  return (
    <div className="space-y-4">
    <MfaPanel onVerified={() => void load()} />
    <Card className="p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display font-bold text-lg">Exigência na plataforma</h2>
        {st && <Badge className="shrink-0 whitespace-nowrap">{st.enforced ? "Exigido" : "Não exigido"}</Badge>}
      </div>
      {failed && <div className="space-y-2"><p role="alert" className="text-sm text-destructive">Não foi possível carregar tudo agora.</p><Button size="sm" variant="outline" onClick={() => void load()}>Tentar de novo</Button></div>}
      {st && (
        <section className="space-y-2 text-sm">
          <p className="text-muted-foreground">Vale só para a administração: com a exigência ligada, a senha sozinha não abre este painel. Para casas e usuários o segundo fator é sempre opcional.</p>
          <p>Seus aplicativos cadastrados: <strong>{st.apps}</strong>{st.apps < MIN_FACTORS ? ` (o recomendado é ${MIN_FACTORS}, em aparelhos diferentes)` : ""}.</p>
          {st.aal2
            ? <Button size="sm" variant={st.enforced ? "outline" : undefined} disabled={busy !== ""} onClick={toggle}>{st.enforced ? "Deixar de exigir" : "Exigir o segundo fator"}</Button>
            : <p>Para mudar a exigência, primeiro {st.apps === 0 ? "cadastre o seu aplicativo" : "confirme o seu código"} no quadro acima.</p>}
        </section>
      )}
      <section className="space-y-2">
        <h3 className="font-semibold text-sm">Quem perdeu o aplicativo</h3>
        {rows?.length === 0 && <p className="text-sm text-muted-foreground">Nenhum pedido em aberto.</p>}
        <ul className="space-y-3">
          {rows?.map((r) => {
            const wait = new Date(r.eligible_at).getTime() > Date.now();
            return (
              <li key={r.id} className="border rounded-lg p-3 space-y-2">
                <p className="text-sm font-semibold">{r.name ?? "Conta"} · {r.kind === "casa" ? "casa" : "pessoa"}</p>
                <p className="text-xs text-muted-foreground">Pedido em {fmt(r.requested_at)} · {r.status === "aprovado" ? "aprovado, falta concluir" : wait ? `pode ser liberado a partir de ${fmt(r.eligible_at)}` : "já pode ser liberado"}</p>
                {r.mine ? <p className="text-xs text-muted-foreground">É o seu próprio pedido: outra pessoa teria de liberar.</p> : (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy !== "" || !st?.aal2 || (r.status === "aberto" && wait)} onClick={() => void decide(r, true)}>{r.status === "aprovado" ? "Concluir" : "Liberar"}</Button>
                    {r.status === "aberto" && <Button size="sm" variant="outline" disabled={busy !== "" || !st?.aal2} onClick={() => void decide(r, false)}>Recusar</Button>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </Card>
    </div>
  );
}
