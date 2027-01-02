import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { fetchPresence, removeFromRoom, type PresenceRow } from "@/lib/video";

/** Quem está na sala, para a casa, quando a chamada é a tela pronta do provedor: remover por aqui bloqueia a volta (pelo botão do provedor, a pessoa entraria de novo). */
export default function RoomPeoplePanel({ meetingId, selfId, onClose }: { meetingId: string; selfId: string; onClose: () => void }) {
  const [list, setList] = useState<PresenceRow[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setList((await fetchPresence(meetingId)).filter((p) => p.firstIn && !p.lastOut)), [meetingId]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [load]);
  const remove = async (p: PresenceRow) => {
    setBusy(true);
    const r = await removeFromRoom(meetingId, p.userId);
    setBusy(false);
    setConfirm(null);
    if (!r.ok) return void toast.error("Não consegui remover agora. Tente de novo.");
    toast.success(`${p.name} saiu da reunião e não volta a entrar.`);
    setList((l) => l?.filter((x) => x.userId !== p.userId) ?? l);
  };
  return (
    <section className="absolute inset-x-0 bottom-0 z-10 flex max-h-[70%] min-h-40 flex-col border-t border-border bg-card shadow-lg" aria-label="Pessoas na sala" data-testid="video-people-panel">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <h2 className="text-sm font-semibold">Pessoas na sala{list ? ` (${list.length})` : ""}</h2>
        <button type="button" className="min-h-9 rounded-lg px-2 text-xs font-semibold hover:bg-muted" onClick={onClose}>Fechar</button>
      </div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3">
        {list?.filter((p) => p.userId !== selfId).length === 0 && <li className="text-xs text-muted-foreground">Ninguém além de você na sala.</li>}
        {list?.filter((p) => p.userId !== selfId).map((p) => (
          <li key={p.userId} className="flex items-center gap-2 rounded-xl border border-border px-3 py-1.5 text-sm" data-testid="video-person">
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            {p.role !== "participante" ? <span className="text-xs text-muted-foreground">Ajuda na sala</span> : confirm === p.userId ? (
              <>
                <button type="button" disabled={busy} onClick={() => void remove(p)} className="min-h-9 rounded-lg bg-destructive px-3 text-xs font-semibold text-destructive-foreground" data-testid="video-remove-confirm">Remover mesmo</button>
                <button type="button" onClick={() => setConfirm(null)} className="min-h-9 rounded-lg px-2 text-xs font-semibold hover:bg-muted">Voltar</button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirm(p.userId)} className="min-h-9 rounded-lg border border-destructive px-3 text-xs font-semibold text-destructive" data-testid="video-remove">Remover</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
