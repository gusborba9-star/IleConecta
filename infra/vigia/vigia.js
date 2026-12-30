// VIGIA do backup: Worker da Cloudflare, fora do GitHub e fora do Supabase, porque quem avisa não pode cair junto com quem é vigiado.
//  minuto 7 das horas de cópia (ritmo.js): aciona a cópia (workflow_dispatch). Minuto 15: se a desta hora não apareceu, aciona de novo (a janela do banco fecha aos 25).
//  a cada 15 min: mede a idade da última cópia CONCLUÍDA e avisa por e-mail quando passa do limite e quando volta.
//  1x por dia: fecha o RPO real do dia anterior (maior intervalo entre cópias). 1x por mês: pede a restauração de prova, que espera a aprovação do proprietário.
// Não tem credencial do banco, nem do bucket do backup, nem chave age. Só: chave do bucket de EVIDÊNCIAS no Backblaze B2 (b2.js), token do GitHub restrito a Actions deste repositório, e-mail.
//  1x por semana (e na primeira vez): manda um e-mail dizendo que está viva. Sem ele, chave de e-mail vencida e vigia parada pareceriam "tudo bem".
// Sem página pública: qualquer visita recebe 404.
import { balde } from "./b2.js";
import { INTERVALO_H, LIMITE_MIN, horaDeCopia } from "./ritmo.js";
export { INTERVALO_H, LIMITE_MIN };
export const LIMITE_ENSAIO_DIAS = 35, REPETIR_AVISO_H = 6, SINAL_DIAS = 7, ENSAIO_RECENTE_DIAS = 25;
const min = (a, b) => Math.round((a - b) / 60000);

/** Decide sem efeito colateral: { acionar, ensaio, avisos[] , estado }. */
export function decidir({ agora, ultimo, restauracao, estado = {}, acionado = null }) {
  const m = new Date(agora).getUTCMinutes(), idade = Number.isFinite(Date.parse(ultimo?.quando)) ? min(agora, Date.parse(ultimo.quando)) : null;
  const inicioDaHora = agora - (agora % 3600000), avisos = [], novo = { ...estado };
  const acionar = horaDeCopia(agora) && m >= 7 && m < 22 && !(Date.parse(ultimo?.quando) >= inicioDaHora) && (!acionado || agora - acionado >= 7 * 60000);
  const regra = (nome, ruim, textoRuim, textoBom) => {
    const a = estado[nome];
    if (ruim && (!a || agora - a >= REPETIR_AVISO_H * 3600000)) { avisos.push({ nome, texto: textoRuim }); novo[nome] = agora; }
    if (!ruim && a) { avisos.push({ nome, texto: textoBom, resolvido: true }); delete novo[nome]; }
  };
  regra("rpo", idade === null || idade > LIMITE_MIN, idade === null ? "Não existe nenhuma cópia concluída do banco." : `A última cópia concluída tem ${idade} minutos (limite ${LIMITE_MIN}).`, `As cópias voltaram ao normal: a última tem ${idade} minutos.`);
  regra("adulteracao", ultimo?.alertas > 0, `A última cópia encontrou ${ultimo?.alertas} sinal(is) de que alguém mexeu no destino do backup. As versões originais estão travadas. Trocar a chave de gravação do B2.`, "Nenhum sinal de alteração nas cópias.");
  const r = Date.parse(restauracao?.quando), dias = Number.isFinite(r) ? (agora - r) / 86400000 : null, ruimR = dias === null || dias > LIMITE_ENSAIO_DIAS || restauracao.aprovado !== true;
  regra("ensaio", ruimR, dias === null ? "Nenhuma restauração de prova foi registrada." : restauracao.aprovado !== true ? "A última restauração de prova REPROVOU: o backup pode não ser recuperável." : `A última restauração de prova tem ${Math.round(dias)} dias (limite ${LIMITE_ENSAIO_DIAS}).`, "A restauração de prova está em dia e aprovada.");
  return { acionar, avisos, estado: novo, idade };
}
/** RPO real de um dia: maior intervalo sem cópia, contando a última do dia anterior e o fim do dia. */
export function rpoDoDia(dia, horas, ultimaAnterior = null) {
  const ini = Date.parse(`${dia}T00:00:00Z`), fim = ini + 86400000, t = [ultimaAnterior ?? ini, ...horas.map((h) => Date.parse(`${dia}T${h.slice(0, 2)}:${h.slice(2, 4)}:${h.slice(4, 6)}Z`)).sort((a, b) => a - b), fim];
  let maior = 0; for (let i = 1; i < t.length; i++) maior = Math.max(maior, t[i] - t[i - 1]);
  return { dia, copias: horas.length, maior_intervalo_min: Math.round(maior / 60000), dentro_do_limite: maior <= LIMITE_MIN * 60000 };
}

/** E-mail semanal de vida. null = ainda não é hora. */
export function sinalDeVida({ agora, ultimo, restauracao, anterior = null }) {
  if (anterior && agora - anterior < SINAL_DIAS * 86400000 - 3600000) return null;
  const c = Date.parse(ultimo?.quando), r = Date.parse(restauracao?.quando);
  return `${Number.isFinite(c) ? `Última cópia concluída há ${min(agora, c)} minutos (limite ${LIMITE_MIN}).` : "Nenhuma cópia concluída registrada."} ${Number.isFinite(r) ? `Última restauração de prova há ${Math.floor((agora - r) / 86400000)} dia(s): ${restauracao.aprovado === true ? "aprovada" : "REPROVADA"}.` : "Nenhuma restauração de prova registrada."}\n\nEste e-mail chega uma vez por semana. Se ele parar de chegar, a vigia do backup parou: avise o responsável técnico.`;
}
/** null = não existe. Fora do ar é erro, não "nenhuma cópia". */
async function lerJson(b, k) { const o = await b.get(k); return o ? JSON.parse(await o.text()) : null; }
async function acionarWorkflow(env, arquivo, inputs) {
  const r = await fetch(`https://api.github.com/repos/${env.REPOSITORIO}/actions/workflows/${arquivo}/dispatches`, { method: "POST", signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${env.TOKEN_GITHUB}`, Accept: "application/vnd.github+json", "User-Agent": "vigia-backup", "X-GitHub-Api-Version": "2022-11-28" }, body: JSON.stringify({ ref: "main", inputs }) });
  if (!r.ok) throw new Error(`GitHub recusou o acionamento (${r.status})`);
}
async function avisar(env, assunto, texto) {
  const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${env.CHAVE_EMAIL}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: env.AVISO_DE, to: [env.AVISO_PARA], subject: assunto, text: texto }) });
  if (!r.ok) throw new Error(`e-mail recusado (${r.status})`);
}
export async function rodar(env, agora) {
  if (env.LIGADA !== "sim") return { desligada: true };
  const b = env.EVIDENCIAS ?? balde(env), d = new Date(agora), erros = [], tenta = async (n, f) => { try { await f(); return true; } catch (e) { erros.push(`${n}: ${e.message}`); return false; } };
  let lido; try { lido = await Promise.all(["ultimo", "restauracao", "vigia"].map((x) => lerJson(b, `estado/${x}.json`))); }
  catch (e) {   // sem o B2 não há memória: aciona a cópia na hora certa (ela reprova sozinha se o destino estiver fora) e avisa em horário fixo, de 6 em 6 horas, para não virar enxurrada
    const m = d.getUTCMinutes(); if (horaDeCopia(agora) && m >= 7 && m < 15) await tenta("acionar", () => acionarWorkflow(env, "backup-horario.yml", { origem: "agendada" }));
    if (d.getUTCHours() % REPETIR_AVISO_H === 0 && m < 15) await tenta("aviso", () => avisar(env, "ATENÇÃO: backup do Ilê Conecta", `A vigia não conseguiu ler as evidências no Backblaze B2 (${e.message}). A idade da cópia é desconhecida.`));
    return { cega: true, erros };
  }
  const [ultimo, restauracao, mem] = lido;
  const x = decidir({ agora, ultimo, restauracao, estado: mem?.avisos ?? {}, acionado: mem?.acionado ?? null }), novo = { avisos: x.estado, acionado: mem?.acionado ?? null, rpo_ate: mem?.rpo_ate ?? null, ensaio_em: mem?.ensaio_em ?? null, vivo_em: mem?.vivo_em ?? null, visto: d.toISOString() };
  if (x.acionar && await tenta("acionar", () => acionarWorkflow(env, "backup-horario.yml", { origem: "agendada" }))) novo.acionado = agora;
  const mes = d.toISOString().slice(0, 7);
  const provada = Date.parse(restauracao?.quando), recente = restauracao?.aprovado === true && agora - provada < ENSAIO_RECENTE_DIAS * 86400000;   // prova aprovada há pouco vale: não pede outra à toa
  if (d.getUTCDate() >= 2 && d.getUTCHours() >= 12 && !recente && mem?.ensaio_em !== mes && await tenta("ensaio", () => acionarWorkflow(env, "restauracao-nuvem.yml", { motivo: "mensal" }))) novo.ensaio_em = mes;
  const ontem = new Date(agora - 86400000).toISOString().slice(0, 10);
  if (novo.rpo_ate !== ontem) await tenta("rpo", async () => {
    const nomes = async (dia) => (await b.list({ prefix: `execucoes/${dia}/`, limit: 1000 })).objects.map((o) => o.key.split("/").at(-1).replace(".json", "")).sort(), ante = new Date(agora - 2 * 86400000).toISOString().slice(0, 10), u = (await nomes(ante)).at(-1);
    const r = rpoDoDia(ontem, await nomes(ontem), u ? Date.parse(`${ante}T${u.slice(0, 2)}:${u.slice(2, 4)}:${u.slice(4, 6)}Z`) : null); await b.put(`rpo/${ontem}.json`, JSON.stringify(r)); novo.rpo_ate = ontem;
  });
  const vida = sinalDeVida({ agora, ultimo, restauracao, anterior: mem?.vivo_em }); if (vida && await tenta("sinal", () => avisar(env, "Backup do Ilê Conecta: a vigia está ativa", vida))) novo.vivo_em = agora;
  if (erros.length && !(mem?.avisos?.falha && agora - mem.avisos.falha < REPETIR_AVISO_H * 3600000)) { x.avisos.push({ nome: "falha", texto: `A vigia não conseguiu agir: ${erros.join("; ")}` }); novo.avisos.falha = agora; }
  if (!erros.length) delete novo.avisos.falha;
  for (const a of x.avisos) if (!await tenta("aviso", () => avisar(env, `${a.resolvido ? "Resolvido" : "ATENÇÃO"}: backup do Ilê Conecta`, a.texto))) { if (!a.resolvido) delete novo.avisos[a.nome]; else novo.avisos[a.nome] = mem.avisos[a.nome]; }   // sem entrega confirmada, tenta de novo na próxima
  await b.put("estado/vigia.json", JSON.stringify(novo));
  return { ...x, erros };
}
export default {
  // registro no painel da Cloudflare: só o que fez, nunca chave nem conteúdo
  async scheduled(ev, env, ctx) { ctx.waitUntil(rodar(env, ev.scheduledTime).then((r) => console.log(JSON.stringify({ desligada: r.desligada, cega: r.cega, idade_min: r.idade, acionou: r.acionar, avisos: r.avisos?.map((a) => a.nome), erros: r.erros })), (e) => { console.error(`vigia falhou: ${e.message}`); throw e; })); },
  async fetch() { return new Response("não encontrado", { status: 404 }); },
};
