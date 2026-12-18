# Nivelamento GitHub × Supabase × Vercel — 17/12/2026

Só leitura nos ambientes hospedados. Nada foi mesclado, publicado ou aplicado no Supabase principal por esta ordem.

## Estado real encontrado
- **GitHub**: `main` = `130bc9c` (PR #409). Produção na Vercel = mesmo SHA (`READY`). Sem commits novos desde 05/12.
- **PRs abertos**: #257 (Termos, conforme o esboço do advogado) — **superado**: a main já contém os quatro textos (Pix, vaga extra, aviso de 30 dias, CPF/CNPJ), em versão mais completa; a diferença é só o estilo ("casa" × "CASA ESPIRITUAL"), decisão do proprietário/advogado. #220 (casa de conta excluída some da rede) — **reaproveitado** como migration `0231` (a 0109 original nunca chegou à main e o banco hospedado só olha a cobrança da plataforma). Rascunhos #1, #2, #4, #5, #6, #139 são históricos de outubro/novembro; mantidos (não se apaga PR/branch).
- **Supabase**: projeto ACTIVE_HEALTHY (Free, us-east-1, Postgres 17). 153 tabelas, todas com RLS; 142 políticas; 674 funções em `public`. Histórico `schema_migrations` tem 77 linhas para 230 arquivos: é esperado, as migrations entram por rollout (`supabase/rollout`) e verificação/impressão digital (`supabase/verify`), não uma a uma. Última linha: 06/12/2026.
- **Edge Functions (11 ativas)**: account-recovery v10, assistant-chat v64, conecta v39, payments v37, platform-billing v40, push-notify v20, purge-files v15, send-email v7, support-admin v18, video v16, e as inertes `stripe-check` v31 e `asaas-sandbox-check` v28 (verify_jwt=true; podem ser apagadas pelo proprietário).
- **Vercel**: variáveis do projeto = só `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (chave pública), nos três ambientes.

## Divergências
1. **Preview e Development apontam para o Supabase de produção** (mesma URL e chave nos três alvos). Qualquer teste manual numa Preview grava no banco real. Mitigação adotada: nenhuma Preview é usada para testar; testes de banco rodam em Postgres local isolado com dados sintéticos (`supabase/verify`). Solução definitiva (depende do proprietário): segundo projeto Supabase de homologação (Free permite) com URL/chave próprias só nos alvos Preview/Development; ou ramificação do Supabase após o Pro.
2. **`house_is_hidden` sem a regra da conta excluída** no banco hospedado → corrigida na migration 0231 (pendente de autorização de rollout). Hoje a única casa de conta excluída está oculta (pelo estado de cobrança), então não há exposição atual, só risco latente.

## Supabase Free — continuidade (objetivo 6)
Feito em 17/12 (somente leitura): status do projeto, `cron.job` e `cron.job_run_details`, `net._http_response` e logs (postgres, edge, function, auth, realtime). Resultado: 38 rotinas ativas, ~3.600 execuções nas últimas 24 h, 0 falhas, requisições HTTP das rotinas às funções sem erro, logs recentes até 00:38 UTC. Nenhuma escrita, migration ou alteração de dados foi feita para isso.
- O que isso mostra: o projeto tem atividade real e contínua, gerada pelas rotinas (video-sweep a cada 5 min, refund-sweep a cada 10, health-check a cada 10 etc.).
- O que NÃO se pode prometer: que uma consulta ou essas rotinas garantam o prazo da política de inatividade do plano Free; a regra é do Supabase e pode mudar.
- Procedimento recomendado: conferir o painel e e-mails do Supabase **semanalmente** (responsável: proprietário), e a cada mudança de plano; se aparecer aviso de pausa, abrir o painel (leitura) e avisar a engenharia. Plano Pro antes do lançamento público elimina o risco.

## Stripe (somente leitura, modo TESTE)
Dois webhooks de teste ativos, ambos apontando para o Supabase de produção: `payments` (checkout.session.completed / async_payment_succeeded / async_payment_failed / expired, charge.refunded) e `platform-billing` (checkout.session.completed / async_payment_succeeded / async_payment_failed / expired, payment_intent.succeeded). Nenhuma chamada em modo real foi feita. Pagamentos reais seguem desativados.

## Privacidade (exclusão de conta)
Verificado no banco: 1 pedido de exclusão, executado; e-mail do login substituído por endereço inválido, acesso banido, perfil anonimizado, identidade retida pelo prazo legal. A casa dessa conta está oculta (hoje pelo estado de cobrança; a 0231 garante também pela regra da conta excluída).

## Entregas preparadas nesta ordem (nada aplicado no hospedado)
- 0231 casa de conta excluída some da rede (dossiê `DOSSIE_MIGRATION_0231.md`, 20/20 locais).
- 0232 indicação: limite mensal sem corrida + recuperação (defeito provado; 19/19 locais).
- 0233 saúde do cron leve (378 ms → 6 ms com 43 mil linhas; 14/14 locais) e limpeza do histórico.
- PR #411: prefixo estável (cache) da assistente das casas.
