// Impressão digital das rotinas agendadas (pg_cron): nome, agenda, comando normalizado.
// Fecha a lacuna do nivelamento: o fingerprint de objetos do schema `public` não cobre o schema `cron`.
import { createHash } from 'node:crypto';
export const normCmd = (c) => String(c ?? '').replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').replace(/\s*;\s*$/, '').trim();
export const hashCmd = (c) => createHash('md5').update(normCmd(c)).digest('hex');
export const nomeDe = (j) => j.jobname ?? `(sem nome:${hashCmd(j.command).slice(0, 8)})`;
/** Compara listas [{jobname,schedule,command}] → { iguais, soNoRepo, soNoHospedado, agendaDiferente, comandoDiferente } */
export function compararCron(repo, hospedado) {
  const m = (l) => new Map(l.map((j) => [nomeDe(j), j]));
  const R = m(repo), H = m(hospedado), r = { iguais: [], soNoRepo: [], soNoHospedado: [], agendaDiferente: [], comandoDiferente: [] };
  for (const [n, h] of H) {
    const x = R.get(n);
    if (!x) { r.soNoHospedado.push(n); continue; }
    if (x.schedule !== h.schedule) r.agendaDiferente.push({ nome: n, repo: x.schedule, hospedado: h.schedule });
    else if (hashCmd(x.command) !== hashCmd(h.command)) r.comandoDiferente.push({ nome: n, repo: hashCmd(x.command), hospedado: hashCmd(h.command) });
    else r.iguais.push(n);
  }
  for (const n of R.keys()) if (!H.has(n)) r.soNoRepo.push(n);
  return r;
}
