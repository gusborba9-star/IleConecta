export interface ExploreHouse {
  ownerId: string; slug: string; name: string; category: string; verified: boolean; cover: string; avatar?: string; bio: string; city: string; state: string;
  tags: string[]; offerings: string; services: string[]; modes: string[]; rituals: { id: string; title: string; startsAt: string; priceCents: number }[];
}
export function toExplore(rows: unknown, cover: string, now: number): ExploreHouse[];
export function filterHouses(houses: ExploreHouse[], f?: { q?: string; intent?: { id: string; label: string; terms: string[] } | null; state?: string; mode?: string }): ExploreHouse[];
export function promotedFirst(houses: ExploreHouse[], owners: string[]): ExploreHouse[];
export function statesOf(houses: ExploreHouse[]): string[];
