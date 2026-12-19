#!/usr/bin/env node
// Heartbeat externo do Supabase de produção (camada PREVENTIVA adicional, não garantia).
// Faz uma leitura REST real e pública (mesma leitura que o site faz) usando SOMENTE a chave publishable
// no cabeçalho `apikey` (nunca em Authorization: a chave sb_publishable_ não é JWT). Sem service_role.
// Não imprime chave, URL completa de consulta nem corpo além do mínimo validado.
import { pathToFileURL } from 'node:url';

export const CONSULTA = '/rest/v1/platform_settings?select=key&key=eq.features&limit=1';
export const CHAVE_ESPERADA = 'features';

/** Valida a configuração. Retorna { ok, erros, url, chave }. Nunca ecoa a chave. */
export function lerConfig(env = process.env) {
  const erros = [];
  const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const chave = String(env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!base) erros.push('SUPABASE_URL ausente');
  else if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(base)) erros.push('SUPABASE_URL fora do formato https://<ref>.supabase.co');
  if (!chave) erros.push('SUPABASE_PUBLISHABLE_KEY ausente');
  else if (!/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(chave)) {
    erros.push('SUPABASE_PUBLISHABLE_KEY não é uma chave publishable (sb_publishable_…); service_role/secret são recusadas');
  }
  return { ok: erros.length === 0, erros, url: base + CONSULTA, chave };
}

/** Interpreta a resposta. Retorna { ok, motivo }. */
export function interpretar(status, corpoTexto) {
  if (status !== 200) return { ok: false, motivo: `HTTP ${status} (esperado 200)`, transitorio: status >= 500 || status === 429 || status === 408 };
  let dados;
  try { dados = JSON.parse(corpoTexto); } catch { return { ok: false, motivo: 'corpo não é JSON válido', transitorio: false }; }
  if (!Array.isArray(dados) || dados.length !== 1) return { ok: false, motivo: 'esperada exatamente 1 linha', transitorio: false };
  if (!dados[0] || dados[0].key !== CHAVE_ESPERADA) return { ok: false, motivo: 'linha sem key "features"', transitorio: false };
  return { ok: true, motivo: 'ok' };
}

/** Executa com timeout e novas tentativas (só para falhas transitórias/rede). */
export async function executar({ env = process.env, fetchImpl = fetch, tentativas = 3, timeoutMs = 15000, esperaMs = 5000, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log } = {}) {
  const cfg = lerConfig(env);
  if (!cfg.ok) { for (const e of cfg.erros) log(`ERRO config: ${e}`); return { ok: false, codigo: 2 }; }
  let ultimo = 'sem tentativa';
  for (let i = 1; i <= tentativas; i++) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(cfg.url, { method: 'GET', headers: { apikey: cfg.chave, Accept: 'application/json' }, signal: ctl.signal, redirect: 'error' });
      const texto = await r.text();
      const v = interpretar(r.status, texto);
      log(`tentativa ${i}/${tentativas}: HTTP ${r.status} em ${Date.now() - t0} ms — ${v.motivo}`);
      if (v.ok) return { ok: true, codigo: 0 };
      ultimo = v.motivo;
      if (!v.transitorio) break; // 401/404/corpo inválido não melhoram com nova tentativa
    } catch (e) {
      ultimo = e && e.name === 'AbortError' ? `timeout de ${timeoutMs} ms` : `falha de rede (${e && e.name})`;
      log(`tentativa ${i}/${tentativas}: ${ultimo}`);
    } finally {
      clearTimeout(timer);
    }
    if (i < tentativas) await dormir(esperaMs * i);
  }
  log(`FALHA do heartbeat: ${ultimo}. Ver docs/governanca/HEARTBEAT_SUPABASE.md (verificação e recuperação).`);
  return { ok: false, codigo: 1, motivo: ultimo };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await executar({});
  process.exit(r.codigo);
}
