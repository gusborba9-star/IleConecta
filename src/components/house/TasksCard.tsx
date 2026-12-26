import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Badge, Button, Card, Input, Label, Modal, Textarea } from "@/components/base";
import { useConfirm } from "@/components/base/Confirm";
import { useApp } from "@/contexts/AppContext";
import { supabase } from "@/lib/supabase";
import { fetchTeam, type StaffMember } from "@/lib/staff";
import { deleteTask, fetchTasks, saveTask, setTaskDone, type HouseTask, type TaskInput } from "@/lib/houseTasks";
import { dueLabel } from "@/lib/taskDueCore";

const EMPTY: TaskInput = { title: "", note: "", due: "", personId: null, assigneeId: null };
export interface TaskPerson { id: string; name: string }

/** Tarefas da casa: o que foi combinado com cada pessoa, com prazo e responsável. A equipe só vê e conclui as próprias. */
export default function TasksCard({ staff = false, person = null, onPersonUsed }: { staff?: boolean; person?: TaskPerson | null; onPersonUsed?: () => void }) {
  const { currentUser } = useApp();
  const confirm = useConfirm();
  const [rows, setRows] = useState<HouseTask[] | null | string>(null);
  const [done, setDone] = useState(false);
  const [team, setTeam] = useState<StaffMember[]>([]);
  const [edit, setEdit] = useState<{ id: string | null; personName: string | null; v: TaskInput } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setRows(await fetchTasks(done)), [done]);
  useEffect(() => { void load(); }, [load]);
  const uid = currentUser?.id;
  useEffect(() => {
    if (staff || !uid || !supabase) return;
    let alive = true;
    void supabase.from("houses").select("id").eq("owner_id", uid).maybeSingle().then(async ({ data }) => { if (data) { const t = await fetchTeam(String(data.id)); if (alive) setTeam(t.members.filter((m) => m.active)); } });
    return () => { alive = false; };
  }, [staff, uid]);
  // "Nova tarefa" vinda da linha de uma pessoa
  useEffect(() => { if (person) { setEdit({ id: null, personName: person.name, v: { ...EMPTY, personId: person.id } }); onPersonUsed?.(); } }, [person, onPersonUsed]);

  if (rows === null || (staff && !done && Array.isArray(rows) && rows.length === 0)) return null; // sem a 0247 no banco, ou sem tarefa para esta pessoa
  const act = async (p: Promise<string | null>, okText: string) => {
    setBusy(true);
    const error = await p;
    setBusy(false);
    if (error) { toast.error(error); return false; }
    toast.success(okText);
    await load();
    return true;
  };
  const submit = async () => {
    if (!edit) return;
    if (edit.v.title.trim().length < 3) return void toast.error("Escreva a tarefa (mínimo de 3 letras).");
    if (await act(saveTask(edit.id, edit.v), "Tarefa salva.")) setEdit(null);
  };
  const set = (p: Partial<TaskInput>) => setEdit((e) => e && { ...e, v: { ...e.v, ...p } });
  return (
    <Card className="p-5 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 font-display text-lg font-bold">{staff ? "Suas tarefas" : "Tarefas"}</h2>
        <Button size="sm" variant="ghost" aria-pressed={done} onClick={() => setDone((d) => !d)}>{done ? "Ver abertas" : "Ver concluídas"}</Button>
        {!staff && <Button size="sm" onClick={() => setEdit({ id: null, personName: null, v: EMPTY })}><Plus className="h-4 w-4" aria-hidden /> Nova tarefa</Button>}
      </div>
      {typeof rows === "string" ? <p role="alert" className="text-sm text-destructive">{rows}</p>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">{done ? "Nenhuma tarefa concluída." : "Nenhuma tarefa aberta. Anote aqui o que combinou com alguém: retornar uma ligação, preparar um material."}</p>
        : (
          <ul className="divide-y divide-border">
            {rows.map((t) => {
              const due = t.doneAt ? null : dueLabel(t.due);
              return (
                <li key={t.id} data-testid="tarefa" className="flex flex-wrap items-start gap-2 py-3 text-sm">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="break-words font-semibold">{t.title}</p>
                    <p className="text-xs text-muted-foreground">{[t.personName, staff ? null : t.assigneeName ?? "Com você"].filter(Boolean).join(" · ")}</p>
                    {t.note && <p className="mt-1 whitespace-pre-line break-words text-muted-foreground">{t.note}</p>}
                    {due && <Badge tone={due.late ? "danger" : "muted"} className="mt-1">{due.text}</Badge>}
                  </div>
                  {t.doneAt ? <Button size="sm" variant="ghost" aria-label={`Reabrir: ${t.title}`} disabled={busy} onClick={() => void act(setTaskDone(t.id, false), "Tarefa reaberta.")}><RotateCcw className="h-4 w-4" aria-hidden /> Reabrir</Button>
                    : <Button size="sm" variant="outline" aria-label={`Concluir: ${t.title}`} disabled={busy} onClick={() => void act(setTaskDone(t.id, true), "Tarefa concluída.")}>Concluir</Button>}
                  {!staff && !t.doneAt && <Button size="sm" variant="ghost" aria-label={`Editar: ${t.title}`} onClick={() => setEdit({ id: t.id, personName: t.personName, v: { title: t.title, note: t.note, due: t.due ?? "", personId: t.personId, assigneeId: t.assigneeId } })}><Pencil className="h-4 w-4" aria-hidden /></Button>}
                  {!staff && <Button size="sm" variant="ghost" aria-label={`Apagar: ${t.title}`} disabled={busy} onClick={async () => { if (await confirm({ title: "Apagar esta tarefa?", message: t.title, confirmLabel: "Apagar", danger: true })) await act(deleteTask(t.id), "Tarefa apagada."); }}><Trash2 className="h-4 w-4" aria-hidden /></Button>}
                </li>
              );
            })}
          </ul>
        )}
      <Modal open={edit !== null} onClose={() => !busy && setEdit(null)} title={edit?.id ? "Editar tarefa" : "Nova tarefa"} maxWidth="max-w-md">
        {edit && (
          <div className="space-y-3">
            {edit.personName && <p className="text-sm">Sobre <strong>{edit.personName}</strong> <button type="button" className="ml-1 min-h-9 text-xs font-semibold text-primary underline" onClick={() => setEdit((e) => e && { ...e, personName: null, v: { ...e.v, personId: null } })}>Desvincular</button></p>}
            <div><Label htmlFor="tf-t">O que fazer</Label><Input id="tf-t" maxLength={120} value={edit.v.title} onChange={(e) => set({ title: e.target.value })} /></div>
            <div><Label htmlFor="tf-d">Prazo (opcional)</Label><Input id="tf-d" type="date" value={edit.v.due} onChange={(e) => set({ due: e.target.value })} /></div>
            {team.length > 0 && (
              <div><Label htmlFor="tf-r">Quem faz</Label>
                <select id="tf-r" className="h-auto min-h-11 w-full rounded-[14px] border border-input bg-card px-3 text-sm" value={edit.v.assigneeId ?? ""} onChange={(e) => set({ assigneeId: e.target.value || null })}>
                  <option value="">Eu</option>{team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select></div>
            )}
            <div><Label htmlFor="tf-n">Observação (opcional)</Label><Textarea id="tf-n" rows={3} maxLength={500} value={edit.v.note} onChange={(e) => set({ note: e.target.value })} /></div>
            <p className="text-xs text-muted-foreground">Só a casa{team.length > 0 ? " e quem faz a tarefa leem" : " lê"} isto. Não escreva dado de saúde nem número de documento.</p>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setEdit(null)}>Cancelar</Button><Button disabled={busy} onClick={() => void submit()}>{busy ? "Salvando…" : "Salvar"}</Button></div>
          </div>
        )}
      </Modal>
    </Card>
  );
}
