import { useEffect, useState } from "react";
import { Bot, UserCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { Button, Modal } from "@/components/base";
import { fetchColleagues, releaseConversation, takeConversation, transferConversation, type Colleague } from "@/lib/handoff";
import { handoffView, type Handoff } from "@/lib/handoffCore";
import { cn } from "@/lib/utils";

/**
 * Faixa fina de uma linha, logo abaixo do cabeçalho do chat: diz quem está com a conversa (assistente, casa ou equipe)
 * e deixa a casa assumir ou devolver à assistente. Com `always` (casa com assistente) fica sempre no lugar, sem pular na tela.
 */
export default function HandoffBar({ conversationId, handoff, viewer, canAct = true, always = false, staff = false, onChange }: {
  conversationId: string; handoff: Handoff | null; viewer: "house" | "client"; canAct?: boolean; always?: boolean; staff?: boolean; onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [mates, setMates] = useState<Colleague[]>([]);
  const [choosing, setChoosing] = useState(false);
  const canPass = viewer === "house" && canAct;
  useEffect(() => {
    setMates([]);
    if (!canPass) return;
    let alive = true;
    void fetchColleagues(conversationId).then((m) => alive && setMates(m));
    return () => { alive = false; };
  }, [conversationId, canPass]);
  const pass = async (to: Colleague) => {
    setBusy(true);
    const error = await transferConversation(conversationId, to.id);
    setBusy(false);
    if (error) return void toast.error(error);
    toast.success(`Conversa passada para ${to.name}.`);
    setChoosing(false);
    onChange();
  };
  const loading = handoff === null;
  const base = loading ? (viewer === "house" ? { tone: "info" as const, text: "Verificando atendimento…", action: null, label: "" } : null) : handoffView(handoff, viewer, { always, staff }) ?? (mates.length > 0 ? { tone: "info" as const, text: "Atendimento da casa", action: null, label: "" } : null);
  const view = base && !canAct ? { ...base, action: null, alt: undefined } : base;
  if (!view) return null;
  const alt = view.alt;
  const run = async (action: "take" | "release" | null = view.action as "take" | "release" | null) => {
    if (busy || !action) return;
    setBusy(true);
    const ok = action === "take" ? await takeConversation(conversationId) : await releaseConversation(conversationId);
    setBusy(false);
    if (!ok) toast.error("Não foi possível atualizar o atendimento. Tente novamente.");
    onChange();
  };
  return (<>
    <div role="status" className={cn("h-9 px-3 text-xs flex items-center gap-2 border-b shrink-0", view.tone === "alert" ? "bg-gold/15 border-gold/40" : "bg-muted/50 border-border")}>
      {view.action === "release" ? <UserCheck className="h-3.5 w-3.5 shrink-0" /> : <Bot className="h-3.5 w-3.5 shrink-0" />}
      <span className="flex-1 min-w-0 truncate">{view.text}</span>
      {mates.length > 0 && (
        <button type="button" disabled={busy} onClick={() => setChoosing(true)} aria-label="Passar a conversa para outra pessoa da casa"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold hover:bg-muted disabled:opacity-60 touch-manipulation">
          <Users className="h-3.5 w-3.5" aria-hidden /> Passar
        </button>
      )}
      {alt && (
        <button type="button" disabled={busy} onClick={() => void run(alt.action as "release")}
          className="shrink-0 h-7 px-3 rounded-full border border-border bg-card text-xs font-semibold hover:bg-muted disabled:opacity-60 touch-manipulation">
          {alt.label}
        </button>
      )}
      {view.action && (
        <button type="button" disabled={busy} onClick={() => void run()}
          className="shrink-0 h-7 px-3 rounded-full border border-border bg-card text-xs font-semibold hover:bg-muted disabled:opacity-60 touch-manipulation">
          {view.label}
        </button>
      )}
    </div>
    <Modal open={choosing} onClose={() => !busy && setChoosing(false)} title="Passar a conversa" maxWidth="max-w-sm">
      <p className="mb-2 text-sm text-muted-foreground">Quem receber é avisado e continua neste mesmo chat.</p>
      <div className="space-y-2">{mates.map((m) => <Button key={m.id ?? "titular"} variant="outline" className="w-full justify-start" disabled={busy} onClick={() => void pass(m)}>{m.name}</Button>)}</div>
    </Modal>
  </>);
}
