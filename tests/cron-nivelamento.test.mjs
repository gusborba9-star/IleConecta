import test from 'node:test';
import assert from 'node:assert/strict';
import { analisarCron, minutosDoDia, maxSimultaneas } from '../scripts/nivelamento/cronExpr.mjs';
import { compararCron, normCmd, hashCmd } from '../scripts/nivelamento/cron.mjs';

test('cronExpr: contagem diária de expressões usadas pelo projeto', () => {
  assert.equal(minutosDoDia('* * * * *').length, 1440);
  assert.equal(minutosDoDia('*/5 * * * *').length, 288);
  assert.equal(minutosDoDia('6-59/10 * * * *').length, 144);
  assert.equal(minutosDoDia('20 * * * *').length, 24);
  assert.deepEqual(minutosDoDia('45 3 * * *'), [3 * 60 + 45]);
  assert.deepEqual(minutosDoDia('1,2 3 * * *'), [181, 182]);
});
test('cronExpr: entradas inválidas são rejeitadas', () => {
  for (const e of ['', '* * * *', '61 * * * *', '*/0 * * * *', 'a * * * *', '5-3 * * * *', '* 24 * * *']) assert.throws(() => analisarCron(e), undefined, e);
});
test('maxSimultaneas detecta coincidência e prova escalonamento', () => {
  assert.equal(maxSimultaneas([{ nome: 'a', schedule: '*/5 * * * *' }, { nome: 'b', schedule: '*/10 * * * *' }]).max, 2);
  assert.equal(maxSimultaneas([{ nome: 'a', schedule: '2-59/5 * * * *' }, { nome: 'b', schedule: '4-59/5 * * * *' }, { nome: 'c', schedule: '6-59/10 * * * *' }]).max, 1);
});
test('compararCron: iguais, só de um lado, agenda e comando divergentes; comentário/espaço não contam', () => {
  const A = [{ jobname: 'x', schedule: '* * * * *', command: 'select 1;' }, { jobname: 'y', schedule: '5 * * * *', command: 'select 2' }, { jobname: 'z', schedule: '1 * * * *', command: 'select 3' }, { jobname: 'só-repo', schedule: '1 * * * *', command: 'a' }];
  const B = [{ jobname: 'x', schedule: '* * * * *', command: '  select   1 -- c\n' }, { jobname: 'y', schedule: '6 * * * *', command: 'select 2' }, { jobname: 'z', schedule: '1 * * * *', command: 'select 4' }, { jobname: 'só-hosp', schedule: '1 * * * *', command: 'b' }];
  const r = compararCron(A, B);
  assert.deepEqual(r.iguais, ['x']); assert.deepEqual(r.soNoRepo, ['só-repo']); assert.deepEqual(r.soNoHospedado, ['só-hosp']);
  assert.equal(r.agendaDiferente[0].nome, 'y'); assert.equal(r.comandoDiferente[0].nome, 'z');
  assert.equal(normCmd('select  1 ;'), 'select 1'); assert.equal(hashCmd('a  b'), hashCmd('a b'));
});
