import { supabase } from "@/lib/supabase";
import { DEFAULT_COVER } from "@/lib/localArt";
import { toExplore } from "@/lib/exploreCore";
import type { ExploreHouse } from "@/lib/exploreCore";

const LIMIT = 300;

/** Casas que qualquer pessoa pode conhecer sem conta. As regras do banco já escondem casa bloqueada, item privado e conteúdo ocultado. */
export async function fetchExplore(): Promise<{ houses: ExploreHouse[]; error: boolean }> {
  if (!supabase) return { houses: [], error: true };
  const { data, error } = await supabase
    .from("houses")
    .select("owner_id, slug, name, category, tags, cover_url, verified, offerings, profiles!houses_owner_id_fkey(avatar_url, bio, city, state), services(title, active, listed, delivery), events(id, title, starts_at, price_cents, status, mode)")
    .order("verified", { ascending: false }).order("created_at", { ascending: true }).limit(LIMIT);
  if (error || !data) return { houses: [], error: true };
  return { houses: toExplore(data, DEFAULT_COVER, Date.now()), error: false };
}
