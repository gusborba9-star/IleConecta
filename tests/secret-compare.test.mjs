import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { safeEqual as a } from '../supabase/functions/push-notify/secret.js';
import { safeEqual as b } from '../supabase/functions/purge-files/secret.js';
import { safeEqual as c } from '../supabase/functions/support-admin/core.js';

for (const [nome, safeEqual] of [['push-notify', a], ['purge-files', b], ['support-admin', c]]) {
  test(`${nome}: safeEqual aceita só segredo idêntico`, () => {
    assert.equal(safeEqual('abc123', 'abc123'), true);
    assert.equal(safeEqual('abc123', 'abc124'), false);
    assert.equal(safeEqual('abc123', 'abc12'), false);
    assert.equal(safeEqual('', ''), false, 'segredo vazio nunca autentica');
    assert.equal(safeEqual(null, 'x'), false); assert.equal(safeEqual('x', undefined), false); assert.equal(safeEqual(1, 1), false);
    assert.equal(safeEqual('á'.repeat(40), 'á'.repeat(40)), true);
  });
}
test('as 3 funções de rotina não comparam o segredo com !== (regressão)', () => {
  for (const f of ['push-notify', 'purge-files', 'support-admin']) {
    const s = readFileSync(new URL(`../supabase/functions/${f}/index.ts`, import.meta.url), 'utf8');
    assert.ok(!/(sent|secret)\s*!==\s*cfg\.webhook_secret/.test(s), f);
    assert.ok(/safeEqual\(/.test(s), f);
  }
});
