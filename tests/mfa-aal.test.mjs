// Segundo fator no servidor: leitura do aal do token, decisão, e garantia (estática) de que as ações com dinheiro passam pela trava antes do Stripe.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aalOfToken, mfaDecision } from "../supabase/functions/payments/aal.js";

const F = (p) => readFileSync(new URL(`../supabase/functions/${p}`, import.meta.url), "utf8");
const jwt = (payload) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;

test("aalOfToken lê só aal1/aal2 do token; lixo e campos forjados viram null", () => {
  assert.equal(aalOfToken(jwt({ aal: "aal2" })), "aal2"); assert.equal(aalOfToken(jwt({ aal: "aal1" })), "aal1");
  for (const bad of [jwt({ aal: "aal3" }), jwt({ user_metadata: { aal: "aal2" } }), jwt({}), "x", "", null, undefined, "a.b.c", "a.%%%.c"]) assert.equal(aalOfToken(bad), null, String(bad));
});
test("mfaDecision: banco sem resposta não abre a porta; quem já provou o segundo fator segue", () => {
  for (const aal of ["aal1", null]) { const d = mfaDecision({ enforced: false, error: { message: "x" }, aal }); assert.equal(d.ok, false); assert.equal(d.status, 503); assert.equal(d.code, "mfa_unavailable"); }
  assert.equal(mfaDecision({ enforced: false, error: { message: "x" }, aal: "aal2" }).ok, true);
  for (const f of ["payments", "platform-billing"]) assert.match(readFileSync(new URL(`../supabase/functions/${f}/index.ts`, import.meta.url), "utf8"), /mfaDecision\(\{ enforced: \w+ === true, error/, `${f} repassa o erro do banco`);
});
test("mfaDecision: desligada não muda nada; ligada só aal2 passa", () => {
  assert.equal(mfaDecision({ enforced: false, aal: null }).ok, true); assert.equal(mfaDecision({ enforced: undefined, aal: null }).ok, true);
  assert.equal(mfaDecision({ enforced: true, aal: "aal2" }).ok, true);
  for (const aal of ["aal1", null, "aal3"]) { const d = mfaDecision({ enforced: true, aal }); assert.equal(d.ok, false); assert.equal(d.code, "mfa_required"); }
});
test("as duas cópias de aal.js são idênticas", () => assert.equal(F("payments/aal.js"), F("platform-billing/aal.js")));

test("payments: administrador delegado não decide dinheiro (só o dono) e as ações privilegiadas exigem aal2", () => {
  const s = F("payments/index.ts");
  assert.match(s, /from\("admins"\)\.select\("user_id"\)\.eq\("user_id", userId\)\.eq\("is_owner", true\)/, "isAdminUser = dono");
  assert.match(s, /case "onboard": \{ const b = await mfaBlock\(req, \w+(\.id)?\)/);
  assert.match(s, /if \(privileged\) \{ const b = await mfaBlock\(req, \w+(\.id)?\)/);
  assert.match(s, /const all = \(await isAdminUser\(userId\)\) && !\(await mfaBlock\(req, userId\)\);/, "sem o código, a conclusão automática cai para os próprios reembolsos");
  assert.match(s, /rpc\("mfa_required_for", \{ p_user: userId \}\)/); assert.doesNotMatch(s, /mfa_enforced/);
  assert.match(s, /if \(!\(await isAdminUser\(userId\)\)\) return fail\("Não autorizado\.", 403\);\s+const b = await mfaBlock\(req, \w+(\.id)?\)/);
  assert.match(s, /aalOfToken\(\(req\.headers\.get\("authorization"\)/);
  // a trava vem antes de qualquer chamada ao núcleo/Stripe nos caminhos privilegiados
  const refundFn = s.slice(s.indexOf("async function refund(req"), s.indexOf("core.executeRefund"));
  assert.ok(refundFn.includes("mfaBlock"));
});
test("platform-billing: cartão e reembolsos exigem aal2 antes de qualquer ação; compras ficam de fora", () => {
  const s = F("platform-billing/index.ts");
  const m = /const MFA_ACTIONS = \[([^\]]+)\]/.exec(s)[1];
  for (const a of ["card_setup", "card_sync", "card_auto", "card_remove", "credit_refund", "plan_refund", "seat_refund", "promo_refund"]) assert.ok(m.includes(`"${a}"`), a);
  for (const a of ["pay", "buy_credits", "buy_promo", "subscribe", "upgrade", "seat"]) assert.ok(!m.includes(`"${a}"`), a + " fora da trava");
  assert.ok(s.indexOf("MFA_ACTIONS.includes") < s.indexOf('input.action === "buy_credits"'), "trava antes de tratar a ação");
  assert.match(s, /mfa_required_for", \{ p_user: user\.id \}/, "a exigência é da pessoa do token, nunca geral");
});
