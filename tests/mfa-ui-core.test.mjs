import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mfaStep, cleanCode, isMfaRequired, MIN_FACTORS } from "../src/lib/mfaCore.js";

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
test("a tela usa a API de MFA do Supabase e está na página de Segurança", () => {
  const p = readFileSync(new URL("../src/components/account/MfaPanel.tsx", import.meta.url), "utf8");
  for (const f of ["mfa.enroll", "mfa.challengeAndVerify", "mfa.listFactors", "getAuthenticatorAssuranceLevel", "mfa_recovery_request", "my_mfa_status"]) assert.ok(p.includes(f), f);
  assert.ok(readFileSync(new URL("../src/pages/Security.tsx", import.meta.url), "utf8").includes("<MfaPanel />"));
});
