// Tarefas, passar conversa e salvos: comportamento, axe e largura; e nada aparece quando o banco ainda não tem a 0247.
import { test, expect } from "@playwright/test";
import { api, U, noHScroll } from "./_api.mjs";
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";
let AxeBuilder = null; try { AxeBuilder = (await import("@axe-core/playwright")).default; } catch { /* sem o pacote */ }
const ME = U(1), HID = U(60), consent = ["termos_cliente", "termos_casa", "dados_sensiveis"].map((k) => ({ doc_key: k, doc_version: LEGAL_VERSION, accepted_at: "2026-11-01T10:00:00Z" })), falta = { status: 404, body: { code: "PGRST202", message: "x" } };
const perfil = (t) => ({ id: ME, account_type: t, display_name: "Casa Axé", avatar_url: null, bio: null, city: "Salvador", state: "BA", country: "BR", created_at: "2026-01-01T00:00:00Z" });
const house = { id: HID, owner_id: ME, name: "Casa Axé", category: "Terreiro", tags: [], cover_url: null, verified: false, offerings: "", plan: "maximo", created_at: "2026-01-01T00:00:00Z", profiles: { avatar_url: null, bio: null, city: "Salvador", state: "BA" } };
const post = (n, txt) => ({ id: U(n), house_id: HID, kind: "geral", category: "geral", event_id: null, content: txt, created_at: "2026-12-20T10:00:00Z", houses: { owner_id: ME }, post_likes: [] });
const tarefa = { id: U(80), title: "Preparar o material combinado para a obrigação de janeiro", note: "Confirmar antes.", due_on: "2026-01-02", person_id: U(9), person_name: "Maria de Fátima Albuquerque", assignee_id: U(70), assignee_name: "Edu", done_at: null };
const pessoas = { role: "titular", segment: "todos", total: 1, counts: { todos: 1, cliente: 1 }, items: [{ person_id: U(9), name: "Maria de Fátima", segments: ["cliente"], purchases: 1 }] };
const casa = (page, rpc = {}) => api(page, { rest: { profiles: perfil("casa"), legal_consents: consent, houses: [house], house_staff: [{ id: U(70), name: "Edu", perms: ["chat_reply"], active: true }] }, rpc: { house_people: pessoas, house_person_timeline: { role: "titular", person: { person_id: U(9), name: "Maria de Fátima" }, events: [] }, house_tasks_list: [tarefa], house_task_save: U(81), ...rpc } });
const axe = async (page) => { if (!AxeBuilder) return; const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes[0].target.join(" ")}`)).toEqual([]); };

test("tarefa nova a partir da pessoa leva pessoa, prazo e responsável", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 }); const calls = await casa(page); await page.goto("/pessoas"); await expect(page.getByTestId("tarefa")).toContainText("Venceu há"); await axe(page);
  await page.getByRole("button", { name: /Maria de Fátima/ }).first().click(); await page.getByRole("button", { name: "Nova tarefa para Maria de Fátima" }).click(); const d = page.getByRole("dialog"); await expect(d.getByText("Maria de Fátima")).toBeVisible(); await axe(page);
  await d.getByLabel("O que fazer").fill("Ligar amanhã"); await d.getByLabel("Prazo (opcional)").fill("2027-01-05"); await d.getByLabel("Quem faz").selectOption({ label: "Edu" }); await d.getByRole("button", { name: "Salvar" }).click(); await expect(page.getByText("Tarefa salva.")).toBeVisible();
  expect(calls.find((c) => c.name === "house_task_save").body).toEqual({ p_id: null, p_title: "Ligar amanhã", p_note: null, p_due: "2027-01-05", p_person: U(9), p_assignee: U(70) });
});
test("tarefas cabem em 320 px e com o texto a 200%", async ({ page }) => { await page.setViewportSize({ width: 320, height: 640 }); await casa(page); await page.goto("/pessoas"); await expect(page.getByTestId("tarefa")).toBeVisible(); await noHScroll(page); await page.setViewportSize({ width: 375, height: 740 }); await page.addStyleTag({ content: "html{font-size:200% !important}" }); await page.waitForTimeout(200); await noHScroll(page); });
test("banco sem a 0247: nem tarefas, nem salvar, nem erro na tela", async ({ page }) => {
  await casa(page, { house_tasks_list: falta }); await page.goto("/pessoas"); await expect(page.getByRole("button", { name: /Maria de Fátima/ }).first()).toBeVisible(); await expect(page.getByRole("heading", { name: "Tarefas" })).toHaveCount(0);
  await page.unrouteAll(); await api(page, { rest: { profiles: perfil("casa"), legal_consents: consent, houses: [house], posts: [post(90, "Aviso da casa")], post_saves: { status: 404, body: { code: "PGRST205", message: "x" } } } }); await page.goto("/comunidade"); await expect(page.getByText("Aviso da casa")).toBeVisible(); await expect(page.getByRole("button", { name: "Compartilhar" })).toBeVisible(); await expect(page.getByRole("button", { name: "Salvar publicação" })).toHaveCount(0);
});
test("salvar guarda na conta, aparece em Salvos e a recusa do banco desfaz", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 }); let nega = false; const calls = await api(page, { rest: { profiles: perfil("casa"), legal_consents: consent, houses: [house], posts: [post(90, "Aviso da casa")], post_saves: (b, _c, r) => (r.method === "GET" ? [] : nega ? { status: 500, body: { message: "falha" } } : { status: 201, body: null }) } });
  await page.goto("/comunidade"); await page.getByRole("button", { name: "Salvar publicação" }).click(); await expect(page.getByRole("button", { name: "Salvo, retirar publicação" })).toBeVisible(); expect(calls.some((c) => c.name === "post_saves" && c.method === "POST" && c.body.post_id === U(90))).toBe(true); await noHScroll(page);
  nega = true; await page.getByRole("button", { name: "Salvo, retirar publicação" }).click(); await expect(page.getByText("Não foi possível salvar agora. Tente de novo.")).toBeVisible(); await expect(page.getByRole("button", { name: "Salvo, retirar publicação" })).toBeVisible();
  await page.getByRole("link", { name: "Salvos" }).click(); await expect(page.getByRole("heading", { name: "Salvos", level: 1 })).toBeVisible(); await expect(page.getByText("Aviso da casa")).toBeVisible(); await axe(page);
});
test("link de publicação antiga, fora das 50 mais novas, abre a publicação", async ({ page }) => {
  await api(page, { rest: { profiles: perfil("casa"), legal_consents: consent, houses: [house], posts: (_b, _c, r) => (/id=in/.test(r.search) ? [post(95, "Aviso antigo")] : [post(90, "Aviso novo")]) } }); await page.goto(`/comunidade?post=${U(95)}`); await expect(page.getByText("Aviso antigo")).toBeInViewport();
});
