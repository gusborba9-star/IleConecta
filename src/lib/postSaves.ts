import { useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";

// Publicações salvas da pessoa logada, na conta (valem em qualquer aparelho). undefined = ainda não lido; null = o banco ainda não tem a 0247.
let owner: string | null = null, saved: string[] | null | undefined, reading = false;
const subs = new Set<() => void>();
const put = (v: string[] | null | undefined) => { saved = v; subs.forEach((f) => f()); };

async function read(userId: string) {
  if (!supabase || reading) return;
  reading = true;
  const { data, error } = await supabase.from("post_saves").select("post_id").order("created_at", { ascending: false }).limit(500);
  reading = false;
  if (owner !== userId) return void ensure(owner);
  put(error ? null : (data ?? []).map((r) => String(r.post_id)));
}
function ensure(userId: string | null) {
  if (userId === owner && saved !== undefined) return;
  if (userId !== owner) { owner = userId; saved = undefined; }
  if (userId) void read(userId);
}
/** Ids salvos, do mais novo ao mais antigo; null enquanto não dá para usar. */
export function useSavedPosts(userId: string | null | undefined): string[] | null {
  const v = useSyncExternalStore((f) => { subs.add(f); ensure(userId ?? null); return () => { subs.delete(f); }; }, () => saved);
  return userId && userId === owner ? v ?? null : null;
}
export async function setPostSaved(postId: string, on: boolean): Promise<string | null> {
  if (!supabase || !saved) return "Indisponível agora.";
  const before = saved;
  put(on ? [postId, ...before.filter((x) => x !== postId)] : before.filter((x) => x !== postId));
  const { error } = on ? await supabase.from("post_saves").insert({ post_id: postId }) : await supabase.from("post_saves").delete().eq("post_id", postId);
  if (!error || error.code === "23505") return null;
  put(before);
  return /500/.test(error.message) ? error.message : "Não foi possível salvar agora. Tente de novo.";
}
