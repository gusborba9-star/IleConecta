// Comprovante, extrato, denúncia e selo com conteúdo na tela: axe (claro e escuro), 320 px e texto a 200%.
import { test, expect } from "@playwright/test";
import { api, U, noHScroll } from "./_api.mjs";
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";

let AxeBuilder = null;
try { AxeBuilder = (await import("@axe-core/playwright")).default; } catch { /* sem o pacote: pula */ }
const ME = U(1), HID = U(60), DONA = U(2), LONGO = "Trabalho de abertura de caminhos com acompanhamento durante três semanas";
const consent = ["termos_cliente", "termos_casa", "dados_sensiveis"].map((k) => ({ doc_key: k, doc_version: LEGAL_VERSION, accepted_at: "2026-11-01T10:00:00Z" }));
const perfil = (tipo) => ({ id: ME, account_type: tipo, display_name: "Maria de Fátima Albuquerque", avatar_url: null, bio: null, city: "Salvador", state: "BA", country: "BR", created_at: "2026-01-01T00:00:00Z" });
const house = { id: HID, owner_id: ME, name: "Casa Axé", category: "Terreiro", tags: [], cover_url: null, verified: false, offerings: "", plan: "intermediario", created_at: "2026-01-01T00:00:00Z", profiles: { avatar_url: null, bio: null, city: "Salvador", state: "BA" } };
const pago = { id: U(71), gross_cents: 123450, status: "estornado", confirmed_at: "2026-12-20T15:00:00Z", created_at: "2026-12-20T15:00:00Z", payment_method: "pix", reservation_id: null, order_id: U(72), member_due_id: null, reservations: null, service_orders: { title: LONGO, scheduled_at: "2026-12-28T18:00:00Z", houses: { name: "Casa Axé", slug: "casa-axe" } } };
const venda = (n, x) => ({ payment_id: U(80 + n), kind: "servico", title: LONGO, person_name: "Maria de Fátima Albuquerque", paid_at: "2026-12-20T15:00:00Z", gross_cents: 123450, platform_fee_cents: 4938, provider_fee_cents: 4965, refunded_cents: 0, net_cents: 113547, method: "card", status: "confirmado", ...x });
const denuncia = { target_table: "posts", target_id: U(90), house_id: HID, house_name: "Casa Axé", house_owner: DONA, author_name: null, excerpt: "Texto denunciado por outra pessoa", n_reports: 3, reasons: ["odio", "menor"], details: ["Ataca outra religião."], first_report: "2026-12-20T15:00:00Z", hidden: true, post_id: null };
const TELAS = [
  { nome: "comprovante devolvido", tela: `/comprovante/${U(71)}`, conta: "pessoa", ver: "Comprovante de pagamento" },
  { nome: "extrato da casa", tela: "/recebimentos", conta: "casa", ver: "Vendas e extrato", texto: /Responder no Stripe/ },
  { nome: "fila de denúncias", tela: "/admin?s=moderacao&c=denuncias-conteudo", conta: "pessoa", adm: true, ver: "Denúncias de conteúdo", texto: /Texto denunciado/ },
  { nome: "contestação no painel financeiro", tela: "/admin?s=dinheiro&c=financeiro", conta: "pessoa", adm: true, ver: "Contestação esperando resposta", texto: /Prazo da casa: 06\/01\/2027/, pend: { total: 1, overdue: 0, counts: { contestacao: 1 }, items: [{ kind: "contestacao", ref_id: U(95), house_id: HID, house_name: "Casa Axé", title: "Contestação de R$ 199,00", detail: "needs_response", priority: "alta", due_at: "2027-01-06T23:59:59Z", overdue: false, since: "2026-12-29T18:56:45Z", tab: "recebimentos" }] } },
  { nome: "selo de verificação", tela: "/admin?s=plataforma&c=verificacao", conta: "pessoa", adm: true, texto: /Casa Axé/ },
];
const abrir = async (page, t) => {
  await api(page, { rest: { profiles: perfil(t.conta), legal_consents: consent, houses: [house], payments: [pago], service_orders: [], platform_settings: [] }, rpc: { ...(t.adm ? { is_admin: true } : {}), admin_pending_center: t.pend ?? { total: 0, overdue: 0, counts: {}, items: [] }, admin_finance_summary: { days: 30, totals: {}, by_kind: [], refunds: {} }, admin_content_reports: [denuncia], my_house_statement: [venda(1), venda(2, { status: "devolvido", refunded_cents: 123450, platform_fee_cents: 0, net_cents: -4965 }), venda(3, { status: "em_contestacao", net_cents: -30438 }), venda(4, { status: "contestacao_perdida", net_cents: -30438 }), venda(5, { status: "contestacao_ganha" })] } });
  await page.goto(t.tela); if (t.ver) await expect(page.getByRole("heading", { name: t.ver }).first()).toBeVisible(); if (t.texto) await expect(page.getByText(t.texto).first()).toBeVisible();
};
for (const t of TELAS) {
  for (const scheme of ["light", "dark"]) test(`axe com conteúdo: ${t.nome} · ${scheme}`, async ({ page }) => {
    test.skip(!AxeBuilder, "pacote @axe-core/playwright não instalado"); await page.setViewportSize({ width: 375, height: 740 }); await page.emulateMedia({ colorScheme: scheme }); await abrir(page, t); await page.waitForTimeout(200);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${(n.failureSummary ?? "").split("\n")[1] ?? ""}`).join(" | ")}`.slice(0, 900))).toEqual([]);
  });
  test(`320 px e texto a 200% sem rolagem lateral: ${t.nome}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 }); await abrir(page, t); await noHScroll(page);
    await page.setViewportSize({ width: 375, height: 740 }); await page.addStyleTag({ content: "html{font-size:200% !important}" }); await page.waitForTimeout(200); await noHScroll(page);
  });
}
test("administração: cabeçalho que abre e fecha fica à esquerda; botão comum segue centralizado", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 }); await abrir(page, TELAS.find((t) => t.nome === "contestação no painel financeiro")); const alinhado = (l) => l.evaluate((e) => getComputedStyle(e).textAlign);
  expect(await alinhado(page.getByRole("button", { name: /Financeiro da plataforma/ }))).toBe("left"); expect(await alinhado(page.getByRole("button", { name: "Atualizar" }))).toBe("center");
});
