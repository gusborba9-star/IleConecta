// Descoberta aberta (sem conta): transforma o que o banco libera ao visitante e filtra por texto, intenção, cidade e estado. Sem React: testável.
import { intentOf, matchesIntent } from "./intentsCore.js";
const plain = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const one = (v) => (Array.isArray(v) ? v[0] : v) ?? {};

/** Como a casa atende: em pessoa, à distância ou dos dois jeitos. */
function modesOf(list) {
  const out = new Set();
  for (const m of list) { if (m === "presencial" || m === "hibrido") out.add("presencial"); if (m && m !== "presencial") out.add("distancia"); }
  return [...out];
}

export function toExplore(rows, cover, now) {
  return (Array.isArray(rows) ? rows : []).filter((r) => /^[a-z0-9-]{2,80}$/.test(String(r?.slug ?? "")) && r.name).map((r) => {
    const p = one(r.profiles), servicos = (r.services ?? []).filter((s) => s.active !== false && s.listed !== false), giras = (r.events ?? []).filter((e) => e.status === "publicado" && Date.parse(e.starts_at) > now);
    return {
      ownerId: String(r.owner_id), slug: String(r.slug), name: String(r.name), category: r.category ? String(r.category) : "Casa Espiritual", verified: r.verified === true,
      cover: r.cover_url || cover, avatar: p.avatar_url ?? undefined, bio: p.bio ? String(p.bio) : "", city: p.city ? String(p.city) : "", state: p.state ? String(p.state) : "",
      tags: Array.isArray(r.tags) ? r.tags.map(String) : [], offerings: r.offerings ? String(r.offerings) : "",
      modes: modesOf([...servicos.map((s) => s.delivery), ...giras.map((e) => e.mode)]),
      services: servicos.map((s) => String(s.title)),
      rituals: giras.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
        .map((e) => ({ id: String(e.id), title: String(e.title), startsAt: String(e.starts_at), priceCents: Number(e.price_cents) || 0 })),
    };
  });
}

/** Palavras do texto precisam aparecer todas; quando o texto é uma intenção ("amor"), vale o sentido, não a palavra. */
export function filterHouses(houses, { q = "", intent = null, state = "", mode = "" } = {}) {
  const meant = intent ?? intentOf(q), words = plain(q).split(/\s+/).filter(Boolean);
  return houses.filter((h) => {
    if (state && h.state !== state) return false;
    if (mode && !h.modes.includes(mode)) return false;
    const fields = [h.name, h.category, h.bio, h.offerings, ...h.tags, ...h.services, ...h.rituals.map((r) => r.title)];
    if (meant) return matchesIntent(meant, fields);
    if (!words.length) return true;
    const hay = plain([...fields, h.city, h.state].join(" | "));
    return words.every((w) => hay.includes(w));
  });
}

/** Destaque pago aparece antes, sempre identificado; o resto mantém a ordem. */
export const promotedFirst = (houses, owners) => {
  const pos = new Map(owners.map((o, i) => [o, i]));
  return [...houses].sort((a, b) => (pos.get(a.ownerId) ?? 1e6) - (pos.get(b.ownerId) ?? 1e6));
};
export const statesOf = (houses) => [...new Set(houses.map((h) => h.state).filter(Boolean))].sort();
