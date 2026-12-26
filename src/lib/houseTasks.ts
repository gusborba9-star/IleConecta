import { supabase } from "@/lib/supabase";

export interface HouseTask { id: string; title: string; note: string; due: string | null; personId: string | null; personName: string | null; assigneeId: string | null; assigneeName: string | null; doneAt: string | null }
export interface TaskInput { title: string; note: string; due: string; personId: string | null; assigneeId: string | null }
type Row = Record<string, unknown>;
const txt = (v: unknown) => (typeof v === "string" && v ? v : null);
const fail = (m?: string) => (m && !/^(Failed|TypeError)/.test(m) ? m : "Não foi possível salvar agora. Tente de novo.");

/** Tarefas abertas (ou as últimas concluídas). A titular recebe todas; a equipe, só as suas. null = o banco ainda não tem a 0247. */
export async function fetchTasks(done = false): Promise<HouseTask[] | null | string> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("house_tasks_list", { p_done: done });
  if (error) return error.code === "PGRST202" ? null : "Não foi possível abrir as tarefas agora.";
  return ((data as Row[] | null) ?? []).map((r) => ({ id: String(r.id), title: String(r.title), note: txt(r.note) ?? "", due: txt(r.due_on), personId: txt(r.person_id), personName: txt(r.person_name), assigneeId: txt(r.assignee_id), assigneeName: txt(r.assignee_name), doneAt: txt(r.done_at) }));
}
export async function saveTask(id: string | null, t: TaskInput): Promise<string | null> {
  if (!supabase) return "Sem conexão.";
  const { error } = await supabase.rpc("house_task_save", { p_id: id, p_title: t.title.trim(), p_note: t.note.trim() || null, p_due: t.due || null, p_person: t.personId, p_assignee: t.assigneeId });
  return error ? fail(error.message) : null;
}
export async function setTaskDone(id: string, on: boolean): Promise<string | null> {
  if (!supabase) return "Sem conexão.";
  const { error } = await supabase.rpc("house_task_done", { p_id: id, p_on: on });
  return error ? fail(error.message) : null;
}
export async function deleteTask(id: string): Promise<string | null> {
  if (!supabase) return "Sem conexão.";
  const { error } = await supabase.rpc("house_task_delete", { p_id: id });
  return error ? fail(error.message) : null;
}
