import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lerConfig, interpretar, executar, CONSULTA } from '../scripts/heartbeat/heartbeat.mjs';

const KEY = 'sb_publishable_' + 'A'.repeat(24);
const OK_ENV = { SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_PUBLISHABLE_KEY: KEY };
const resp = (status, body) => async () => ({ status, text: async () => body });
const mudo = [];
const base = { env: OK_ENV, esperaMs: 0, dormir: async () => {}, log: (m) => mudo.push(m) };

test('config: ausência de URL e chave falha com código 2', async () => {
  const r = await executar({ ...base, env: {}, fetchImpl: () => { throw new Error('não deve chamar'); } });
  assert.equal(r.ok, false); assert.equal(r.codigo, 2);
});
test('config: recusa service_role/secret/JWT e URL fora do padrão', () => {
  for (const k of ['sb_secret_' + 'A'.repeat(30), 'eyJhbGciOiJIUzI1NiJ9.x.y', 'service_role']) assert.equal(lerConfig({ ...OK_ENV, SUPABASE_PUBLISHABLE_KEY: k }).ok, false);
  assert.equal(lerConfig({ ...OK_ENV, SUPABASE_URL: 'http://abcdefghijklmnopqrst.supabase.co' }).ok, false);
  assert.equal(lerConfig({ ...OK_ENV, SUPABASE_URL: 'https://evil.com' }).ok, false);
  assert.equal(lerConfig(OK_ENV).ok, true);
});
test('config: a chave nunca aparece nas mensagens de erro', () => {
  const c = lerConfig({ ...OK_ENV, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_' + 'Z'.repeat(30) });
  assert.ok(!c.erros.join(' ').includes('ZZZZ'));
});
test('interpretar: 200 com a linha esperada passa; demais casos falham', () => {
  assert.equal(interpretar(200, '[{"key":"features"}]').ok, true);
  for (const [s, b] of [[200, '[]'], [200, '{}'], [200, 'html'], [200, '[{"key":"x"}]'], [200, '[{"key":"features"},{"key":"features"}]'], [401, '{}'], [404, ''], [503, '']]) assert.equal(interpretar(s, b).ok, false, `${s} ${b}`);
  assert.equal(interpretar(503, '').transitorio, true);
  assert.equal(interpretar(401, '').transitorio, false);
});
test('executar: sucesso na 1ª tentativa; usa só apikey, sem Authorization, GET, sem service_role', async () => {
  let visto;
  const r = await executar({ ...base, fetchImpl: async (u, o) => { visto = { u, o }; return { status: 200, text: async () => '[{"key":"features"}]' }; } });
  assert.equal(r.ok, true); assert.equal(r.codigo, 0);
  assert.equal(visto.o.method, 'GET'); assert.equal(visto.o.headers.apikey, KEY);
  assert.ok(!Object.keys(visto.o.headers).some((h) => h.toLowerCase() === 'authorization'));
  assert.ok(visto.u.endsWith(CONSULTA));
});
test('executar: 503 transitório é repetido e recupera', async () => {
  let n = 0;
  const r = await executar({ ...base, fetchImpl: async () => (++n < 3 ? { status: 503, text: async () => '' } : { status: 200, text: async () => '[{"key":"features"}]' }) });
  assert.equal(r.ok, true); assert.equal(n, 3);
});
test('executar: 401 não é repetido e falha com código 1', async () => {
  let n = 0;
  const r = await executar({ ...base, fetchImpl: async () => { n++; return { status: 401, text: async () => '{}' }; } });
  assert.equal(r.ok, false); assert.equal(r.codigo, 1); assert.equal(n, 1);
});
test('executar: corpo inválido falha sem repetir', async () => {
  let n = 0;
  const r = await executar({ ...base, fetchImpl: async () => { n++; return { status: 200, text: async () => '[]' }; } });
  assert.equal(r.codigo, 1); assert.equal(n, 1);
});
test('executar: timeout real (abort) é repetido e termina em falha', async () => {
  let n = 0;
  const lento = (u, o) => { n++; return new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))); };
  const r = await executar({ ...base, timeoutMs: 20, tentativas: 3, fetchImpl: lento });
  assert.equal(r.ok, false); assert.equal(r.codigo, 1); assert.equal(n, 3); assert.match(r.motivo, /timeout/);
});
test('executar: falha de rede é repetida', async () => {
  let n = 0;
  const r = await executar({ ...base, fetchImpl: async () => { n++; throw Object.assign(new Error('boom'), { name: 'TypeError' }); } });
  assert.equal(r.codigo, 1); assert.equal(n, 3);
});
test('logs nunca contêm a chave', async () => {
  const logs = [];
  await executar({ ...base, log: (m) => logs.push(m), fetchImpl: async () => ({ status: 401, text: async () => KEY }) });
  assert.ok(!logs.join('\n').includes(KEY));
});
test('workflow: gatilhos, permissões e ausência de segredos/chaves privilegiadas', () => {
  const y = readFileSync(new URL('../.github/workflows/supabase-heartbeat.yml', import.meta.url), 'utf8');
  assert.match(y, /schedule:\s*\n\s*- cron: '17 6 \* \* \*'/);
  assert.match(y, /workflow_dispatch:/);
  assert.match(y, /permissions: \{\}/);
  assert.match(y, /timeout-minutes: 5/);
  assert.ok(!/pull_request/.test(y.replace(/#.*$/gm, '')), 'sem gatilho de PR');
  const sc = y.replace(/#.*$/gm, '');
  assert.ok(!/secrets\./.test(sc), 'sem segredos');
  assert.ok(!/service_role|sb_secret_|eyJ/.test(sc), 'sem chave privilegiada nem JWT');
  assert.match(y, /sb_publishable_/);
  assert.match(y, /add-mask/);
  assert.match(y, /persist-credentials: false/);
});
