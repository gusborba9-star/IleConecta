# Matriz de conclusão — ordem de 17/12/2026

Classes: **CV** concluído e validado · **IA** implementado, aguardando validação/autorização · **PC** parcialmente concluído · **BE** bloqueado por dependência externa · **AD** aguardando decisão do proprietário · **DL** deliberadamente adiado para pré-lançamento.

| Objetivo | Estado anterior | Resultado | Evidência | Alterações | Risco residual | Dependência | Próximo marco | Classe |
|---|---|---|---|---|---|---|---|---|
| 6. Supabase Free sem suspensão | Sem verificação desde 05/12 | Projeto ACTIVE_HEALTHY; 38 rotinas ativas (~3.600 execuções/24 h, 0 falhas), logs recentes | `get_project`, `cron.job_run_details`, `net._http_response`, logs (leitura) | Nenhuma (só leitura) | Regra de inatividade é do Supabase; não há garantia por consulta | Conferência semanal no painel (proprietário) | Supabase Pro antes do lançamento | CV (ação) / DL (Pro) |
| 1. Nivelamento GitHub×Supabase×Vercel | Não conferido desde 05/12 | main=`130bc9c`=produção Vercel; 153 tabelas c/ RLS; 11 funções; 77 linhas de migração (rollout por fingerprint); Stripe teste | `NIVELAMENTO_2026-12-17.md` | Relatório | Preview/Dev no Supabase de produção (P0) | Decisão do proprietário | Separação na preparação de infra | CV |
| 2. PRs #220 / #257 | Abertos, conflitando | #257 superado (conferido frase a frase); #220 reaproveitado na 0231 | `DOSSIE_MIGRATION_0231.md` | PR #410 (0231) | Rollout da 0231 pendente | Autorização específica | Aplicar após dossiê aprovado | IA |
| 2. Divergência Preview/Dev/Prod (P0) | Não detectada | Detectada e documentada; regras provisórias | `SEPARACAO_DEV_PREVIEW_PRODUCAO.md` | Docs | Teste manual em Preview grava em produção | Decisão e execução na preparação de infra | Projeto de homologação | AD |
| 3. Segurança P0/P1 do banco | Auditoria de 11/2026 | Sem política de escrita aberta; anon sem escrita; colunas sensíveis protegidas por gatilho; funções privilegiadas checam dono/permissão | Consultas ao catálogo (17/12) | Nenhuma | 21 tabelas com grant de escrita sem política (negadas por RLS; higiene); 6 políticas permissivas múltiplas | — | Revisão de grants na preparação | CV |
| 3. Integridade da indicação (P1 financeiro-comercial) | Limite mensal furável | Defeito provado (6 concedidos p/ limite 3) e corrigido na 0232; falha de processamento recuperável | `verify_0232.mjs` 19/19 | PR #410 | Aplicação pendente; fraude de múltiplas contas só pela regra de rede já existente | Autorização específica | Aplicar | IA |
| 3. Privacidade: exclusão de conta | Pendência antiga | Operacional: 1 exclusão executada, anonimização conferida; casa oculta | Consultas (17/12) | 0231 (regra explícita) | — | — | — | CV |
| 3. Avisos do Supabase classificados | Não classificados | 18 anon + 320 authenticated SECURITY DEFINER + 83 sem política: todos classificados, sem ação em massa | `CLASSIFICACAO_AVISOS_SUPABASE_2026-12-17.md` | Docs | Melhorias B (limite de taxa em `track_campaign`/`referral_lookup`, grants de gatilhos) | — | Revisão de permissões | CV |
| 3. Autenticação: proteção de senhas vazadas | Aviso do Supabase | Indisponível no Free | Advisor | Nenhuma | Aceita até o Pro | Pro | Ligar na migração | DL |
| 3. Financeiro/conciliação | — | 0 referências de pagamento duplicadas; 2 reservas "confirmada" sem pagamento são teste de outubro | Consultas (17/12) | Nenhuma (dado de produção) | Dados de teste na base | Autorização p/ limpeza | Limpeza de lançamento | DL |
| 4. Cache da assistente das casas | Data/hora no meio do prompt: nada da casa cacheável | Prompt em parte fixa (cache_control) + dinâmica; log `assistant_cache` | `tests/assistant-cache.test.mjs` (5), 1055 unitários | PR #411 | Economia NÃO medida (precisa chave real após publicar a função) | Merge/deploy autorizados + Teste da assistente | Medir fração em cache | IA |
| 4. Banco: carga da verificação de saúde | `health_check` 1,8 s × 4.337 chamadas (maior carga) | `health_cron` 378→6 ms local; limpeza do histórico separada (proposta, não autorizada) | `verify_0233.mjs` 29/29 | PR #410 (0233) | Medição em produção após aplicar | Autorização específica | Aplicar | IA |
| 4. Realtime / demais consultas | — | Realtime já mínimo (2 tabelas filtradas); demais consultas baratas | `pg_stat_statements` | Nenhuma | — | — | — | CV |
| 5. Validação ponta a ponta e adversarial | Suítes de etapas anteriores | CI do PR (unitários + 4 partes de interface) e testes locais de banco; ver lacunas | CI #410/#411; verify_0231/0232/0233 | Harness local corrigido (stubs) | Não reexecutado: E2E de pagamentos no Deno (sem acesso à rede para baixar o Deno); corrida de convites (script antigo incompatível com o esquema atual) | — | Reativar esses dois scripts na preparação de infra | PC |
| 5. Vídeo (beta) | Implantado, teste real pendente | Sem mudança; consumo por casa visível na administração | ROTEIRO_TESTE_VIDEO.md | — | Teste com 3 dispositivos não feito | Proprietário (dispositivos) | Rodada de teste real | BE |
| 5. Pagamentos | Stripe teste | Mantido em teste; 2 webhooks de teste ativos | API Stripe (leitura, teste) | Nenhuma | — | Autorização p/ pagamentos reais | Lançamento | DL |
| 8. Pro Vercel/Supabase | — | Roteiro e checklist prontos | `PREPARACAO_LANCAMENTO.md` | Docs | Custos a conferir na contratação | Proprietário | Contratar antes do lançamento | DL |
| 9. Documentação oficial | — | Roadmap 156–159, Mapa Técnico, Protocolo §12, Regras §6 | PRs #410/#411 | Docs | Blueprint inalterado (nenhuma divergência de produto) | — | — | CV |

## Histórico executado antes desta ordem (05/12/2026, sob autorização anterior)
Merges dos PRs #407–#409; migrations 0225–0230 aplicadas; função `video` v16 publicada; linhas sintéticas de ensaio criadas e removidas em produção (0 resíduos conferidos). Nenhuma dessas ações se repetiu nesta ordem.

## Itens de decisão ou ação do proprietário
Autorizar (ou não) rollout das migrations 0231, 0232, 0233 e merge dos PRs #410/#411 (e publicação da função `assistant-chat`); decidir o ambiente de homologação; conferência semanal do painel Supabase; teto de gasto na OpenRouter; teste de vídeo com 3 dispositivos; resposta do advogado sobre vídeo; apagar `stripe-check` e `asaas-sandbox-check`; contratar Supabase Pro e Vercel Pro antes do lançamento; limpeza de dados de teste.


## Integração e conferência pós-merge (18/12/2026)
| Item | Evidência |
|---|---|
| PR #410 | Merge (squash) `025fe9f`; 8 checks verdes no SHA final `395ee26`; deploy de produção READY nesse SHA |
| PR #411 | Merge (squash) `bc7eaba0e04ce52320c723be5b53e63b1c9514db`; 8 checks verdes no head `9664d4b`; árvore da main == árvore do head validado (md5 da lista de arquivos idêntico); nenhuma alteração adicional na integração |
| Deploy Vercel | `dpl_CB74AFyphxiWfZsE2bR7pd1st4DV`, produção, SHA `bc7eaba`, READY, aliases ileconecta.com.br e www; único deploy, consequência exclusiva do merge |
| Workflows | Nenhum workflow aplica migrations (busca em `.github/workflows`); `deploy-functions.yml` é manual e não foi executado |
| Supabase (leitura) | 77 linhas de migração (inalterado); md5 `house_is_hidden` b4753f5b…, `referral_on_first_login` 85bfddb9…, `health_cron` 2cf9ecb5… = definições antigas (0231–0233 NÃO aplicadas); `assistant-chat` v64, hash 56740bcc… (NÃO publicada) |
| Retenção do histórico do cron | Adiada; sem rotina de limpeza |
| Cache da assistente | Merge feito; economia segue NÃO medida; só vale após publicar a função (depende de autorização específica) |
