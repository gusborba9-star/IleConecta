# Nivelamento contínuo GitHub × Vercel × Supabase

Diretriz do proprietário (18/12/2026): a stack é um sistema integrado; o repositório não pode andar muito à frente do banco, a Vercel não pode publicar versão incompatível com o backend e o Supabase não pode acumular divergência sem rastreio. **Sincronização nunca é declarada por contagem de migrations ou de versões**: compara-se o estado efetivo de cada objeto.

## Como se mede (reproduzível, somente leitura)
| Camada | Instrumento | O que compara |
|---|---|---|
| Banco | `supabase/verify/fingerprint.sql` rodado no hospedado **e** no Postgres local com as migrations do repositório (`supabase/verify/pgbase.mjs`, privilégios padrão do Supabase) | 3.070 objetos do schema `public` por hash: tabelas (colunas, tipos, defaults, RLS), funções (corpo), permissões de função e de tabela, políticas, gatilhos, índices, restrições, visões |
| Funções de borda | `get_edge_function` × `supabase/functions/<slug>/` | cada arquivo, normalizado |
| Vercel | `list_deployments` (SHA do deploy de produção × SHA da main) e `filter_project_envs` (nomes, alvos, host) | SHA publicado, estado, variáveis por alvo |
| GitHub | main, PRs abertos, migrations versionadas | o que existe só em código |
| Rotinas (`pg_cron`) | `node scripts/nivelamento/comparar_cron.mjs <export de cron.job>`: reconstrói o banco com `cronExtension` e compara nome, agenda e comando normalizado | as 38 rotinas (o fingerprint de `public` não as cobria) |
Comando: `node scripts/nivelamento/comparar.mjs banco <fingerprint_hospedado.json>` e `... funcao <slug> <json>`; núcleo puro testado em `tests/nivelamento-core.test.mjs`. Divergências aceitas (com justificativa) ficam em `supabase/verify/nivelamento_aceitas.json`. Comentários `--` e indentação são normalizados porque o hospedado não guarda os comentários do editor.
Rotina: rodar a cada integração na main, antes e depois de qualquer aplicação no banco ou publicação de função, e no relatório. Reaproveita-se a evidência enquanto nada mudou (a main ou o hospedado).

## Matriz em 18/12/2026 (main `103135e` após a #415; deploy de produção `dpl_6yPJ8uNt…` READY nesse SHA; conteúdo do site idêntico ao anterior)
| Item | GitHub | Vercel | Supabase | Situação | Risco | Ação |
|---|---|---|---|---|---|---|
| Site (código web) | main `103135e` | produção `dpl_6yPJ8uNt…` no SHA `103135e` | — | **Sincronizado** | — | — |
| Variáveis do site | — | só `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (chave pública), iguais em production/preview/development | — | **Divergência de arquitetura** (Preview/Dev apontam para produção); mitigada em código pela guarda (#413) | Médio (mitigado) | Camada 2: projeto de homologação + variáveis por alvo (autorização) |
| Schema `public` (tabelas, RLS, políticas, gatilhos, índices, restrições, visões, permissões) | migrations 0001–0230 | — | 2.470 objetos idênticos ao repositório | **Sincronizado** | — | — |
| Funções SQL (674) | migrations 0001–0230 | — | 673 idênticas + 1 aceita | **Sincronizado** (1 textual aceita: `admin_recovery_get`, parênteses equivalentes) | Nulo | Alinhar numa próxima aplicação autorizada |
| 0231 `house_is_hidden` | versionada | — | definição antiga | **Apenas versionado** | Baixo (casa de conta excluída só some por outras regras; latente) | Aplicar após export + autorização |
| 0232 `referral_on_first_login` | versionada | — | definição antiga (corrida do limite mensal) | **Apenas versionado** | Médio-baixo (indicação comercial; programa hoje desligado por padrão) | Idem |
| 0233 `health_cron` | versionada | — | definição antiga | **Apenas versionado** | Baixo (carga: 1,8 s × 4.337 chamadas) | Superada: substituída pela 0241 (23/12/2026); não será aplicada |
| Heartbeat Supabase (workflow) | `supabase-heartbeat.yml` na main após o merge | — | só leitura REST pública (`platform_settings`), nada alterado | **Sincronizado** (não toca o banco) | Baixo (GitHub pode desativar agendamentos após 60 dias sem atividade) | Conferir a aba Actions mensalmente; ver `HEARTBEAT_SUPABASE.md` |
| Timeouts `pg_net` (32 de 186) | — | — | 6 `net.http_post` sem `timeout_milliseconds` (padrão 5 s) | **Pendência aberta** | Baixo (sem efeito na atividade) | Decidir (a)/(b) em `HEARTBEAT_SUPABASE.md` §9 |
| 0234 rotinas de funções de borda | versionada (`fase6-conclusao`), `verify_0234` 50/50 | — | 8 rotinas com definição antiga; `refund-sweep` e `promotions-tick` **só existem no hospedado**; `recovery-queue` */5 no hospedado e */10 nas migrations antigas | **Apenas versionado** (lacuna de nivelamento fechada na comparação de rotinas) | Médio-baixo (timeouts de 5 s sem efeito na atividade; falhas de função invisíveis) | Aplicar após export + autorização (`PACOTE_PROMOCAO_0234.md`) |
| 0235 rotinas sem efeito duplicado | versionada (`fase6-idempotencia`), `verify_idempotencia_rotinas` 52/52, reversão testada | — | `sec_event_push`, `account_deletions_due`, `anonymize_account_and_queue`, `platform_auto_attempt_begin` com as definições antigas; `platform_auto_attempt_resumed` inexistente | **Apenas versionado** | Médio-baixo (brechas de duplicidade em e-mail de recuperação, fila de arquivos da exclusão e cobrança automática após 24 h) | Aplicar junto da 0234, com autorização |
| `account-recovery`, `platform-billing`, `purge-files` (idempotência) | `fase6-idempotencia` | — | código anterior (token novo a cada tentativa; sem busca da cobrança anterior) | **Apenas versionado** | Médio-baixo | Publicar com autorização, após validar a busca do Stripe em TESTE |
| 0236 índices de FK / 0237 políticas únicas de leitura + `member_owns_due` | versionadas; `verify_0236_0237` 30/30 (144 cenários: 140 idênticos + 4 da correção B1); `verify_cadeia_0231_0237` 21/21 (isolada, ordem crescente/decrescente, reversão encadeada); plano em `PLANO_PROMOCAO_UNICO_0231_0237.md` | — | sem os 18 índices; políticas múltiplas em 6 tabelas (assessor) | **Apenas versionado** | Baixo (banco com ≤ 34 linhas por tabela; ganho só com volume) | Lote 3 do pacote de promoção, com autorização |
| `push-notify`, `purge-files`, `support-admin` | comparação de segredo em tempo constante (`fase6-conclusao`) | — | código anterior (`!==`) | **Apenas versionado** | Baixo (endurecimento) | Publicar com autorização |
| `assistant-chat` | #411 na main (cache do prefixo) | — | v64, código anterior | **Apenas versionado** | Baixo (só custo) | Publicação com autorização |
| `conecta` | `knowledge.js` com o texto de visitas e interesse (PR #398) | — | v39 sem esse trecho | **Divergente: versionado, não publicado** | Baixo (a assistente de apoio ainda não conhece o texto de visitas) | Publicar junto da próxima rodada de funções, com autorização |
| Demais 8 funções (`payments`, `platform-billing`, `account-recovery`, `send-email`, `support-admin`, `video`, `push-notify`, `purge-files`) | arquivos | — | todos os arquivos idênticos | **Sincronizado** | — | — |
| `stripe-check`, `asaas-sandbox-check` | sem fonte no repositório | — | v31 / v28, inertes | **Só hospedado** | Baixo (inertes) | Excluir após autorização |
| Migrações registradas | 230 arquivos | — | 77 linhas (rollout por impressão digital) | Não usar como prova | — | O registro é informativo; vale o fingerprint |
| Stripe (teste) | — | — | 2 webhooks de teste ativos para as funções de produção | Coerente | — | — |
Resumo: o hospedado equivale **exatamente** às migrations até a 0230; a única diferença de banco é o que está versionado e não aplicado (0231–0233).

## Regra de integração para frente
1. Nenhuma migration entra na main sem verificação local, dossiê/rollback e entrada na tabela acima como "apenas versionado".
2. Merge com função de borda alterada abre item "versionado, não publicado" aqui, com plano de publicação e reversão.
3. Quando o item é aplicado/publicado, repete-se só a comparação do objeto afetado e atualiza-se a linha.
4. Ao ficar mais de uma semana "apenas versionado", o item sobe para o relatório como risco de reconciliação.
