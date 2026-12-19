#!/usr/bin/env node
// Uso: node scripts/nivelamento/comparar_cron.mjs <cron_hospedado.json>  (lista de {jobname,schedule,command,active})
// Reconstrói o banco local com TODAS as migrations e compara o schema cron. Somente leitura do hospedado (arquivo exportado).
import { readFileSync } from 'node:fs';
import { freshDb, admin } from '../../supabase/verify/pgbase.mjs';
import { compararCron } from './cron.mjs';
const hosp = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { c, failed } = await freshDb('cron_cmp', { with64: true, max: 9999, supabaseDefaults: true, cronExtension: true });
if (failed.length) console.error('migrations com erro:', failed);
const { rows } = await c.query('select jobname, schedule, command from cron.job order by jobname');
await c.end(); const a = await admin(); await a.query('drop database if exists cron_cmp'); await a.end();
const r = compararCron(rows, hosp);
console.log(JSON.stringify({ repo: rows.length, hospedado: hosp.length, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v : v])) }, null, 1));
