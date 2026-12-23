import test from "node:test";
import assert from "node:assert/strict";
import { backendAllowed, serverBackendAllowed, isProdSupabaseUrl, PROD_HOSTS } from "../src/lib/envGuardCore.js";

const PROD = "https://filsjhnfrpnqukedlkhf.supabase.co";
const STG = "https://abcdefghij.supabase.co";

test("produção: só os endereços oficiais usam o banco de produção", () => {
  for (const h of PROD_HOSTS) assert.equal(backendAllowed(PROD, h), true, h);
  assert.equal(backendAllowed(PROD, "WWW.ileconecta.com.br"), true);
  assert.equal(backendAllowed(PROD, "ileconecta.com.br:443"), true);
});
test("Preview, localhost e endereços parecidos NÃO usam o banco de produção", () => {
  for (const h of ["ile-conecta-git-x-gustavo-borba-s-projects.vercel.app", "ile-conecta-eb9nkgm1h-gustavo-borba-s-projects.vercel.app", "localhost", "127.0.0.1", "", undefined, "ileconecta.com.br.evil.com", "evil-ileconecta.com.br", "ile-conecta.vercel.app.evil.com"])
    assert.equal(backendAllowed(PROD, h), false, String(h));
});
test("homologação, mock e local isolados seguem livres; sem URL nunca há backend", () => {
  assert.equal(backendAllowed(STG, "preview.vercel.app"), true);
  assert.equal(backendAllowed("http://sb.test", "localhost"), true);
  assert.equal(backendAllowed("http://127.0.0.1:54321", "localhost"), true);
  assert.equal(backendAllowed(undefined, "ileconecta.com.br"), false);
  assert.equal(backendAllowed("", "ileconecta.com.br"), false);
});
test("detecção da URL de produção ignora maiúsculas e não quebra com tipos estranhos", () => {
  assert.equal(isProdSupabaseUrl(PROD.toUpperCase()), true);
  assert.equal(isProdSupabaseUrl(null), false);
  assert.equal(isProdSupabaseUrl(42), false);
});
test("servidor: só VERCEL_ENV=production lê o banco de produção", () => {
  assert.equal(serverBackendAllowed(PROD, "production"), true);
  for (const e of ["preview", "development", "", undefined]) assert.equal(serverBackendAllowed(PROD, e), false, String(e));
  assert.equal(serverBackendAllowed(STG, "preview"), true);
  assert.equal(serverBackendAllowed(undefined, "production"), false);
});

import { shouldBlockProdBackend } from "../src/lib/envGuardCore.js";
test("construção: Preview/Development com a URL de produção são construídos sem backend; produção, CI local e homologação seguem", () => {
  const prod = "https://filsjhnfrpnqukedlkhf.supabase.co", other = "https://abc.supabase.co";
  assert.equal(shouldBlockProdBackend(prod, "preview"), true); assert.equal(shouldBlockProdBackend(prod, "development"), true);
  assert.equal(shouldBlockProdBackend(prod, "production"), false); assert.equal(shouldBlockProdBackend(prod, undefined), false); assert.equal(shouldBlockProdBackend(prod, ""), false);
  assert.equal(shouldBlockProdBackend(other, "preview"), false); assert.equal(shouldBlockProdBackend(undefined, "preview"), false);
});
