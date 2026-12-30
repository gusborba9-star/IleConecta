import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mfaStep, cleanCode, isMfaRequired, MIN_FACTORS, nextFactorName, abandoned, verifyAny, responseAsksMfa, VERIFY_MSG } from "../src/lib/mfaCore.js";

test("mfaStep: sem fator cadastra; com fator em aal1 desafia; aal2 está ok; só 1 fator pede o segundo", () => {
  assert.equal(mfaStep({ factors: [], aal: "aal1" }).step, "enroll"); assert.equal(mfaStep({ factors: null, aal: null, enforced: true }).blocked, true);
  assert.equal(mfaStep({ factors: [{ status: "unverified" }], aal: "aal1" }).step, "enroll", "fator não confirmado não conta");
  assert.deepEqual(mfaStep({ factors: [{ status: "verified" }], aal: "aal1" }), { step: "challenge", verified: 1, needSecond: true, needChallenge: true, blocked: false });
  const ok = mfaStep({ factors: [{ status: "verified" }, { status: "verified" }], aal: "aal2" }); assert.equal(ok.step, "ok"); assert.equal(ok.needSecond, false); assert.equal(MIN_FACTORS, 2);
  assert.equal(mfaStep({ factors: [{ status: "verified" }], aal: "aal2" }).needSecond, true);
});
test("cleanCode aceita só 6 dígitos (espaços ignorados)", () => {
  assert.equal(cleanCode("123 456"), "123456"); for (const b of ["12345", "1234567", "abcdef", "", null, "12 34 5a"]) assert.equal(cleanCode(b), null);
});
test("isMfaRequired reconhece o código do servidor", () => {
  assert.equal(isMfaRequired({ code: "mfa_required" }), true); assert.equal(isMfaRequired({ message: "x mfa_required" }), true); assert.equal(isMfaRequired(null), false); assert.equal(isMfaRequired({ code: "outro" }), false);
});
test("isMfaRequired também reconhece a recusa do Auth na troca de senha", () => {
  assert.equal(isMfaRequired({ code: "insufficient_aal" }), true); assert.equal(isMfaRequired({ message: "AAL2 session is required to update email or password when MFA is enabled." }), true);
});
test("nome do próximo aplicativo nunca repete, mesmo com um removido do meio", () => {
  assert.equal(nextFactorName(null), "Aplicativo 1"); assert.equal(nextFactorName([{ friendly_name: "Aplicativo 2" }]), "Aplicativo 1"); assert.equal(nextFactorName([{ friendly_name: "Aplicativo 1" }, { friendly_name: "Aplicativo 2" }]), "Aplicativo 3");
});
test("só o cadastro de aplicativo não confirmado é tratado como abandonado", () => {
  assert.deepEqual(abandoned([{ id: "a", status: "verified", factor_type: "totp" }, { id: "b", status: "unverified", factor_type: "totp" }, { id: "c", status: "unverified", factor_type: "phone" }]), ["b"]); assert.deepEqual(abandoned(undefined), []);
});
test("verifyAny: o código de qualquer aplicativo confirmado vale; para na hora em limite ou queda", async () => {
  const fs = [{ id: "a", status: "verified" }, { id: "x", status: "unverified" }, { id: "b", status: "verified" }], errado = { code: "mfa_verification_failed" };
  const roda = async (resp) => { const vistos = []; const r = await verifyAny(fs, "123456", async (id) => { vistos.push(id); return resp[id]; }); return [r, vistos.join("")]; };
  assert.deepEqual(await roda({ a: errado, b: null }), ["ok", "ab"]); assert.deepEqual(await roda({ a: null, b: errado }), ["ok", "a"]); assert.deepEqual(await roda({ a: errado, b: errado }), ["codigo", "ab"]);
  assert.deepEqual(await roda({ a: { status: 429 } }), ["limite", "a"]); assert.deepEqual(await roda({ a: { message: "fetch failed" } }), ["falha", "a"]);
  assert.equal(await verifyAny([], "123456", async () => null), "sem_fator"); for (const k of ["codigo", "limite", "falha", "sem_fator"]) assert.ok(VERIFY_MSG[k]);
});
test("a janela do código só abre com 403 de função dizendo mfa_required, e a resposta continua legível para quem chamou", async () => {
  const r = (b, status = 403) => new Response(typeof b === "string" ? b : JSON.stringify(b), { status }), F = "https://x.supabase.co/functions/v1/payments";
  const sim = r({ error: "x", code: "mfa_required" }); assert.equal(await responseAsksMfa(F, sim), true); assert.equal((await sim.json()).code, "mfa_required");
  for (const [u, res] of [[F, r({ code: "outro" })], [F, r("não é json")], [F, r({ code: "mfa_required" }, 200)], ["https://x.supabase.co/rest/v1/rpc/y", r({ code: "mfa_required" })]]) assert.equal(await responseAsksMfa(u, res), false);
});
test("a tela usa a API de MFA do Supabase e está na página de Segurança", () => {
  const p = ["MfaPanel", "MfaChallenge"].map((f) => readFileSync(new URL(`../src/components/account/${f}.tsx`, import.meta.url), "utf8")).join("\n");
  for (const f of ["mfa.enroll", "mfa.challengeAndVerify", "mfa.listFactors", "getAuthenticatorAssuranceLevel", "mfa.unenroll", "mfa_recovery_request", "mfa_recovery_cancel", "my_mfa_status"]) assert.ok(p.includes(f), f);
  assert.ok(readFileSync(new URL("../src/pages/Security.tsx", import.meta.url), "utf8").includes("<MfaPanel />"));
});
