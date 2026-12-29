// Extrato de vendas da casa: leitura defensiva, totais, períodos e planilha. Valores sempre em centavos inteiros, vindos do livro-razão. Sem rede: testável.
export const KIND_LABEL = { ritual: "Ritual", servico: "Serviço", mensalidade: "Mensalidade de membro", venda: "Venda" };
export const STATUS_LABEL = { recebido: "Recebido", devolvido: "Devolvido", devolvido_em_parte: "Devolvido em parte", em_contestacao: "Em contestação no banco", contestacao_perdida: "Contestação perdida", contestacao_ganha: "Contestação ganha" };
const int = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));

export function readStatement(rows) {
  return (Array.isArray(rows) ? rows : []).filter((r) => r && r.payment_id && int(r.gross_cents) !== null).map((r) => ({
    id: String(r.payment_id), kind: r.kind in KIND_LABEL ? r.kind : "venda", title: r.title ? String(r.title) : "Venda pela plataforma", person: r.person ? String(r.person) : "", paidAt: String(r.paid_at ?? ""),
    gross: int(r.gross_cents), fee: int(r.platform_fee_cents) ?? 0, provider: int(r.provider_fee_cents), refunded: int(r.refunded_cents) ?? 0, net: int(r.net_cents) ?? 0, method: r.method === "pix" ? "Pix" : r.method === "card" ? "Cartão" : "",
    status: r.status in STATUS_LABEL ? r.status : "recebido",
  })).map((r) => ({ ...r, adjust: r.net - (r.gross - r.refunded - r.fee - (r.provider ?? 0)) })); // o que o livro tem além de venda, devolução e tarifas: retirada (ou volta) por contestação no banco
}

/** Enquanto o banco não tem a função própria (0246): as mesmas contas direto das linhas do livro que a casa já pode ler, sem o nome da venda. */
export function fromLedger(entries) {
  const by = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    const v = int(e.amount_cents); if (v === null || !e.payment_id) continue;
    const r = by.get(e.payment_id) ?? { payment_id: e.payment_id, kind: "venda", title: null, person: null, paid_at: e.created_at, gross_cents: 0, platform_fee_cents: 0, provider_fee_cents: null, refunded_cents: 0, casa: 0, note: null };
    if (e.entry_type === "bruto") { if (v > 0) { r.gross_cents += v; r.title = e.note ?? r.title; r.paid_at = e.created_at; } else r.refunded_cents -= v; }
    else if (e.entry_type === "plataforma") r.platform_fee_cents += v;
    else if (e.entry_type === "taxa_provedor") r.provider_fee_cents = (r.provider_fee_cents ?? 0) + v;
    else if (e.entry_type === "casa" || e.entry_type === "ajuste") r.casa += v;
    by.set(e.payment_id, r);
  }
  return readStatement([...by.values()].filter((r) => r.gross_cents > 0).map((r) => ({ ...r, net_cents: r.casa - (r.provider_fee_cents ?? 0), status: r.refunded_cents >= r.gross_cents ? "devolvido" : r.refunded_cents > 0 ? "devolvido_em_parte" : "recebido" })))
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
}

export function totals(rows) {
  const t = { count: rows.length, gross: 0, fee: 0, provider: 0, refunded: 0, adjust: 0, net: 0, pending: 0 };
  for (const r of rows) { t.gross += r.gross; t.fee += r.fee; t.provider += r.provider ?? 0; t.refunded += r.refunded; t.adjust += r.adjust; t.net += r.net; if (r.provider === null && r.status === "recebido") t.pending++; }
  return t;
}

/** Os últimos 12 meses, do atual para trás, com o primeiro e o último dia (calendário de Brasília). */
export function months(now = new Date()) {
  const [y, m] = now.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1)), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)), iso = (x) => x.toISOString().slice(0, 10);
    return { id: iso(d).slice(0, 7), label: d.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }), from: iso(d), to: iso(last) };
  });
}

export const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(,\d+)?$/.test(s)) s = `'${s}`; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; // texto de cliente nunca vira fórmula
const real = (c) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));
export const day = (iso) => (Number.isNaN(Date.parse(iso)) ? "" : new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }));
export function statementCsv(rows) {
  const head = ["Data", "Tipo", "Venda", "Cliente", "Forma", "Pago pelo cliente", "Comissão da plataforma", "Tarifa do pagamento", "Devolvido", "Contestação no banco", "Líquido da casa", "Situação", "Código"];
  const lines = rows.map((r) => [day(r.paidAt), KIND_LABEL[r.kind], r.title, r.person, r.method, real(r.gross), real(r.fee), r.provider === null ? "a confirmar" : real(r.provider), real(r.refunded), real(r.adjust), real(r.net), STATUS_LABEL[r.status], receiptCode(r.id)]);
  return "\uFEFF" + [head, ...lines].map((l) => l.map(cell).join(";")).join("\r\n") + "\r\n";
}
/** Código curto que casa e cliente veem igual, para achar a venda numa conversa ou no suporte. */
export const receiptCode = (id) => String(id ?? "").replace(/-/g, "").slice(0, 8).toUpperCase();
