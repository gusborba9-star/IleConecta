import { supabase } from "./supabase";
import type { FirstStepsData } from "./firstStepsCore.js";

/** O que a casa já preparou, lido do banco com a permissão da própria titular. null = não deu para ler (o guia não aparece, em vez de acusar falta do que existe). */
export async function fetchFirstSteps(ownerId: string): Promise<FirstStepsData | null> {
  if (!supabase) return null;
  const { data: h, error } = await supabase.from("houses").select("id, slug, cover_url, offerings, profiles!houses_owner_id_fkey(avatar_url, bio)").eq("owner_id", ownerId).maybeSingle();
  if (error || !h) return null;
  const head = { count: "exact" as const, head: true };
  const [sv, bk, ev, hr, ac, as, fo] = await Promise.all([
    supabase.from("services").select("id", head).eq("house_id", h.id).eq("active", true),
    supabase.from("services").select("id", head).eq("house_id", h.id).eq("active", true).eq("bookable", true),
    supabase.from("events").select("id", head).eq("house_id", h.id).eq("status", "publicado"),
    supabase.from("house_availability").select("house_id", head).eq("house_id", h.id),
    supabase.from("house_payment_accounts").select("charges_enabled").eq("owner_id", ownerId).maybeSingle(),
    supabase.from("assistants").select("display_name").eq("house_id", h.id).maybeSingle(),
    supabase.from("follows").select("house_id", head).eq("house_id", h.id),
  ]);
  if ([sv, bk, ev, hr, ac, as, fo].some((r) => r.error)) return null;
  const p = (Array.isArray(h.profiles) ? h.profiles[0] : h.profiles) as { avatar_url: string | null; bio: string | null } | null;
  return {
    slug: h.slug ?? null, avatar: p?.avatar_url ?? null, cover: h.cover_url, about: [p?.bio, h.offerings].filter(Boolean).join(" "),
    services: sv.count ?? 0, bookable: bk.count ?? 0, events: ev.count ?? 0, hours: hr.count ?? 0, charges: ac.data?.charges_enabled === true, assistant: Boolean(String(as.data?.display_name ?? "").trim()), followers: fo.count ?? 0,
  };
}
