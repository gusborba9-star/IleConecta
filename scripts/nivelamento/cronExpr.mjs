// Avaliador mínimo de expressões cron de 5 campos (minuto hora dia mês dia-da-semana), suficiente para as rotinas do projeto.
// Suporta *, listas, intervalos, passos (*/n, a-b/n, a/n). Usado para provar que as chamadas às funções de borda não coincidem.
const faixa = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
function campo(txt, [min, max]) {
  const out = new Set();
  for (const parte of txt.split(',')) {
    const [base, passoTxt] = parte.split('/');
    const passo = passoTxt ? Number(passoTxt) : 1;
    if (!Number.isInteger(passo) || passo < 1) throw new Error(`passo inválido: ${parte}`);
    let a, b;
    if (base === '*') [a, b] = [min, max];
    else if (base.includes('-')) [a, b] = base.split('-').map(Number);
    else { a = Number(base); b = passoTxt ? max : a; }
    if (![a, b].every(Number.isInteger) || a < min || b > max || a > b) throw new Error(`campo fora da faixa: ${parte}`);
    for (let v = a; v <= b; v += passo) out.add(v);
  }
  return out;
}
export function analisarCron(expr) {
  const c = String(expr).trim().split(/\s+/);
  if (c.length !== 5) throw new Error(`expressão cron inválida: ${expr}`);
  return c.map((t, i) => campo(t, faixa[i]));
}
/** Minutos do dia (0..1439) em que roda, para um dia genérico (ignora dia/mês/semana ≠ '*'). */
export function minutosDoDia(expr) {
  const [m, h] = analisarCron(expr);
  const r = [];
  for (const hh of [...h].sort((a, b) => a - b)) for (const mm of [...m].sort((a, b) => a - b)) r.push(hh * 60 + mm);
  return r;
}
/** Maior número de rotinas que disparam no mesmo minuto, e onde. */
export function maxSimultaneas(jobs /* [{nome, schedule}] */) {
  const cont = new Map();
  for (const j of jobs) for (const t of minutosDoDia(j.schedule)) { const l = cont.get(t) ?? []; l.push(j.nome); cont.set(t, l); }
  let max = 0, onde = [];
  for (const [t, l] of cont) { if (l.length > max) { max = l.length; onde = [{ minuto: t, rotinas: l }]; } else if (l.length === max) onde.push({ minuto: t, rotinas: l }); }
  return { max, ocorrencias: onde.length, exemplo: onde[0] ?? null };
}
