// O repositório é público: nenhum segredo pode entrar nele, e nenhum código de terceiro pode mudar sozinho dentro dos workflows.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
const PADROES = { "Stripe LIVE": /\b[sr]k_live_[A-Za-z0-9]{16,}/, "Stripe TEST": /\b[sr]k_test_[A-Za-z0-9]{24,}/, "assinatura de webhook": /\bwhsec_[A-Za-z0-9+/=]{24,}/, "token do Supabase": /\bsbp_[a-z0-9_]{32,}/, "chave secreta do Supabase": /\bsb_secret_[A-Za-z0-9_-]{16,}/, "chave privada age": /AGE-SECRET-KEY-1[0-9A-Z]{50,}/, "token do GitHub": /\b(gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})/, Resend: /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}/, OpenRouter: /\bsk-or-v1-[a-f0-9]{40,}/, Anthropic: /\bsk-ant-[A-Za-z0-9_-]{30,}/, Google: /\bAIza[0-9A-Za-z_-]{35}/, AWS: /\bAKIA[0-9A-Z]{16}\b/, "chave privada PEM": /-----BEGIN [A-Z ]*PRIVATE KEY-----/, "JWT completo": /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{40,}\.[A-Za-z0-9_-]{20,}/, "banco com senha": /postgres(ql)?:\/\/[a-z_.]+:[^@/\s"'$`{*]{8,}@[a-z0-9.-]+\.supabase\.(com|co)\b/, "chave do B2": /\bK00[0-9][A-Za-z0-9+/]{27}\b/ };
/** Valores falsos usados por testes, um a um. Entrada nova aqui precisa ser justificada na revisão. */
const FALSOS = { "tests/stripe-validador-seguranca.test.mjs": ["Stripe LIVE"] };
const achar = (t) => Object.entries(PADROES).filter(([, r]) => r.test(t)).map(([n]) => n);
test("nenhum arquivo versionado contém segredo", () => {
  const achados = []; for (const f of execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean)) { let t; try { t = readFileSync(f, "utf8"); } catch { continue; } for (const n of achar(t)) if (!FALSOS[f]?.includes(n)) achados.push(`${f}: ${n}`); }
  assert.deepEqual(achados, [], "só o arquivo e o tipo são mostrados. Se for real: trocar a credencial primeiro, depois remover");
});
test("a varredura reconhece cada tipo (os exemplos são montados aqui, para não existirem no arquivo)", () => {
  const x = (n, c = "a") => c.repeat(n), ex = { "Stripe LIVE": "sk_" + "live_" + x(24), "Stripe TEST": "rk_" + "test_" + x(24), "assinatura de webhook": "whsec_" + x(32), "token do Supabase": "sbp_" + "fc_" + x(40), "chave secreta do Supabase": "sb_" + "secret_" + x(22), "chave privada age": "AGE-SECRET-" + "KEY-1" + x(58, "Q"), "token do GitHub": "ghp_" + x(36), Resend: "re_" + x(8) + "_" + x(20), OpenRouter: "sk-or-" + "v1-" + x(64), Anthropic: "sk-" + "ant-" + x(40), Google: "AIza" + x(35), AWS: "AKIA" + x(16, "A"), "chave privada PEM": "-----BEGIN " + "PRIVATE KEY-----", "JWT completo": ["eyJ" + x(30), "eyJ" + x(50), x(43)].join("."), "banco com senha": "postgresql://postgres.x:" + x(20) + "@aws-0.pooler.supabase.com", "chave do B2": "K00" + "5" + x(27) };
  assert.deepEqual(Object.keys(ex).sort(), Object.keys(PADROES).sort()); for (const [n, v] of Object.entries(ex)) assert.deepEqual(achar(`x = "${v}"`), [n], n); for (const v of ["sb_publishable_" + x(30), "postgresql://postgres:***@db.supabase.co", "sk_test_…", "re_1UVcxmBJ38OHLLDvqncspdsm"]) assert.deepEqual(achar(v), [], v);
});
test("ações de terceiros fixadas por SHA; exceção só para os dois fluxos que serão aposentados", () => {
  const AGUARDAM = ["deploy-functions.yml", "enable-auth-hook.yml"]; for (const f of readdirSync(".github/workflows")) { const y = readFileSync(`.github/workflows/${f}`, "utf8"); if (!AGUARDAM.includes(f)) for (const [, u] of y.matchAll(/uses:\s*(\S+)/g)) assert.match(u, /@[0-9a-f]{40}$/, `${f}: ${u}`); assert.doesNotMatch(y, /pull_request_target/, `${f}: PR de fora não pode rodar com os segredos daqui`); assert.match(y, /^permissions:/m, `${f}: permissões precisam ser declaradas`); assert.doesNotMatch(y, /permissions:\s*write-all|contents: write/, f); }
});
