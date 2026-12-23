# Plano único de promoção — migrations 0231–0237 e funções de borda (19/12/2026)

Estado: **preparado, NADA aplicado ou publicado.** Cada grupo abaixo é uma **autorização independente** do proprietário; autorizar um não autoriza outro. Este documento é a visão de conjunto; os pacotes parciais (`PLANO_APLICACAO_0231_0232_0233.md`, `PACOTE_PROMOCAO_0234.md`, `DOSSIE_MIGRATION_0231.md`) continuam valendo como detalhe.
Base: `main` após a #423; banco hospedado = schema da migration **0230** (77 migrações; impressão digital por objeto idêntica ao repositório até a 0230; `house_is_hidden` md5 `b4753f5b…`).
**Não se promove para "diminuir a diferença numérica".** Cada item entra por mérito (coluna "Natureza") e por autorização.

## 1. As migrations, uma a uma
| Nº | Objeto | Natureza | Essencial? | Depende de | Reversão | Provas (sobre a `main`) |
|---|---|---|---|---|---|---|
| 0231 | `house_is_hidden` (casa de conta excluída some da rede) | **correção funcional latente** (privacidade; hoje compensada por outras regras) | recomendada antes do lançamento; não urgente | nada | `0231_rollback.sql` | `verify_0231`, `verify_cadeia` |
| 0232 | `referral_on_first_login` (limite mensal de indicação sem corrida) | **correção funcional** (regra comercial; risco médio-baixo de extrapolar o limite sob simultaneidade) | recomendada antes de divulgar indicação | nada | `0232_rollback.sql` | `verify_0232`, `verify_cadeia` |
| 0233 | `health_cron` leve | **desempenho/carga** (1,8 s × 4.337 chamadas) | **adiável** | nada; **decisão do proprietário sobre retenção do histórico do cron** | `0233_rollback.sql` | `verify_0233` |
| 0234 | agendador de rotinas (timeout 30 s, minutos distintos, resultado rastreado) e reagendamento de 8 rotinas | **confiabilidade** (32 de 186 respostas expiravam; "succeeded" sem resposta) | recomendada antes do lançamento | **sobe junto da 0235** | `0234_rollback.sql` (restaura as 8 definições hospedadas) | `verify_0234`, `verify_idempotencia_rotinas`, 37 testes |
| 0235 | idempotência: `sec_event_push`, `account_deletions_due`, `anonymize_account_and_queue`, `platform_auto_attempt_begin`, `platform_auto_attempt_resumed` | **correção funcional/financeira** (efeito em dobro; cobrança automática) | recomendada antes de cobrar de verdade | 0234 (junto); as funções do G2 usam a RPC nova e toleram sua ausência | `0235_rollback.sql` | `verify_idempotencia_rotinas` 52/52 |
| 0236 | 18 índices de chaves estrangeiras | **desempenho** (sem impacto hoje) | **adiável** | nada | `0236_rollback.sql` | `verify_0236_0237` |
| 0237 | 6 tabelas com política de leitura única + `member_owns_due` | **desempenho + correção latente** (B1: política de leitura do membro que nunca casava; sem falha visível no app) | **adiável** | nada | `0237_rollback.sql` (remove a função) | `verify_0236_0237` 30/30, `tests/migration-0236-0237` |

**Independência, ordem e reversão provadas sobre a `main`** (`supabase/verify/verify_cadeia_0231_0237.mjs`, 21/21): cada migration, aplicada **sozinha** sobre o schema 0230 (o do hospedado), aplica, é repetível e sua reversão devolve o schema **idêntico** ao de 0230 (impressão digital por objeto); as sete em ordem crescente **e** inversa aplicam sem erro, reaplicar tudo não muda nada, e a reversão encadeada 0237→0231 volta ao schema 0230. (A verificação achou que a 0237 não era repetível; corrigido com `drop policy if exists` antes de cada `create policy`.) A rotina completa local (`scripts/local/rotina_completa.mjs`) roda todas as `verify_*` e a auditoria de segurança do banco sobre a `main`.

Hashes (16 primeiros hex do sha256; conferidos por `tests/plano-promocao-hashes.test.mjs`):
| Nº | migration | reversão |
|---|---|---|
| 0231 | `094aadf7ee74f6ac` | `80d788dad8d1111d` |
| 0232 | `cacb85feb25a5447` | `bf4d24483f8e3fc5` |
| 0233 | `f5e5ca2b3ba779fb` | `8f2f6e0c559c193b` |
| 0234 | `1e1cddc11af2c21a` | `a1db419e40ef9cdb` |
| 0235 | `1e9ee41d2d66b95e` | `a6a136b7199f8797` |
| 0236 | `dd45822a6537ec1d` | `25ffc7bd612bc420` |
| 0237 | `56c6e83489e8bdb9` | `62bc722cde02bf9b` |
(O hash de 0235 que constava em `PACOTE_PROMOCAO_0234.md` estava defasado; corrigido.)

## 2. As sete funções de borda à frente do hospedado
Hospedada = versão no Supabase hoje; repositório = pasta `supabase/functions/<slug>` da `main` (hash do conjunto de arquivos e commit que a alterou). `payments` (37), `video` (16) e `send-email` (7) estão idênticas; `stripe-check` e `asaas-sandbox-check` são inertes (exclusão depende de autorização).
| Função | Hospedada | Repositório (commit; hash do conjunto) | O que mudou | Migration exigida | Compatível com o schema 0230? | Risco funcional | Segurança | Precisa promover? |
|---|---|---|---|---|---|---|---|---|
| `account-recovery` | v10 | #420 `f8731d3`; `e54df5a1…` | link de confirmação derivado do pedido por HMAC; chaves de idempotência estáveis | **0235** (aviso de segurança idempotente por pedido) | **sim**: no 0230 `sec_event_push` ignora o `req` extra | baixo; sem 0235 o aviso pode duplicar numa repetição (como hoje) | melhora | sim, **após 0234+0235** |
| `platform-billing` | v40 | #420 `f8731d3`; `7744dda8…` | busca do PaymentIntent anterior antes de recobrar; baixa adiada em falha passageira | **0235** (`platform_auto_attempt_resumed`, guarda da tentativa N+1) | **sim**: sem a RPC assume "retomada" (conservador) | **o mais sensível (cobrança)**; isolado, sem 0235, faz uma busca extra no Stripe por tentativa e, se a busca falhar, **não cobra naquela rodada** (atraso, nunca dobro) | neutra | sim, **após 0235 e após a validação Stripe TESTE** |
| `purge-files` | v15 | #419+#420 `f8731d3`; `96fee48c…` | `runPurge` extraído; segredo em tempo constante | nenhuma | sim | baixo | melhora | sim (independente) |
| `support-admin` | v18 | #419 `6212f50`; `0b75855c…` | segredo em tempo constante | nenhuma | sim | baixo | melhora | sim (independente) |
| `push-notify` | v20 | #419 `6212f50`; `0798aef5…` | idem | nenhuma | sim | baixo | melhora | sim (independente) |
| `assistant-chat` | v64 | #411 `bc7eaba`; `dfd68723…` | prefixo estável para cache do provedor | nenhuma | sim | baixo (só custo; `PLANO_PUBLICACAO_ASSISTANT_CHAT.md`) | neutra | opcional/econômica |
| `conecta` | v39 | #398 `c6ab71a`; `f635f9ad…` | base de conhecimento "Visitas e interesse" | nenhuma | sim | baixo (assistente de apoio desatualizada) | neutra | opcional |

**Publicação isolada que causaria incompatibilidade:** nenhuma das sete quebra contra o schema 0230. Duas ficam **abaixo do desenho** sem a 0235 (`account-recovery`, `platform-billing`); por isso entram **depois** das migrations. Nenhuma migration exige função nova (a 0234 usa as mesmas chamadas). Sentido inverso: a 0235 sobre as funções atuais é compatível (pré-flight da #420).
**Integração com a #425 (fechamento técnico, migrations 0238–0242):** os hashes de `account-recovery`, `platform-billing`, `purge-files` e `support-admin` acima são os do repositório DEPOIS da #425 (a #425 alterou essas quatro funções e a `payments`; `push-notify`, `assistant-chat` e `conecta` seguem iguais). O plano de 0231–0237 continua válido e independente (`verify_cadeia_0231_0237`); as migrations 0238–0242 e a publicação das funções alteradas por elas formam um pacote à parte, que exige autorização específica (funções ANTES da 0241; `payments` antes da rotina da 0242).
Código de retorno (o que está hoje no hospedado): `account-recovery` e `platform-billing` = repositório em `6212f50`; `purge-files`, `support-admin`, `push-notify` = `4685878`; `assistant-chat` = `025fe9f`; `conecta` = `a2b2311`. Antes de publicar, **salvar a fonte hospedada** (`get_edge_function`) como instantâneo; a reversão é republicar essa fonte.

## 3. O export de segurança (o que é e o que NÃO é)
Pré-requisito do proprietário antes de qualquer alteração de banco: exportar o **schema `public`** e as tabelas **`house_referrals`, `house_rewards`, `houses`, `profiles`**.
- **É:** cópia de definições e de dados dessas tabelas, para comparar antes/depois e reconstruir manualmente os objetos tocados.
- **NÃO é:** backup completo (sem `auth`, `storage`, `vault`, `cron`, `net` nem as demais tabelas), **nem ponto de restauração**, **nem prova de que a restauração funciona** — nenhuma restauração foi ensaiada. O plano gratuito do Supabase **não tem backup diário gerenciado**.
- A reversão de **schema** vem dos `rollback/*.sql` (testados localmente). Os grupos abaixo **não alteram dados de produto**, e é por isso que o export parcial é aceitável como conferência.

## 4. Grupos de autorização (independentes) e ordem sugerida
Ordem sugerida: **G1 → G2 → (G3) → G4**; G5 em qualquer momento após o export. Entre grupos: conferir a impressão digital e esperar ao menos uma janela de rotinas (≈ 1 h) sem anomalia.

### G1 — 0231 + 0232 (correções funcionais latentes)
- **Pré-requisitos:** export de segurança; autorização; nenhum deploy em andamento.
- **Pré-checks (leitura):** md5 de `house_is_hidden` = `b4753f5b…` e definição antiga de `referral_on_first_login`; `select count(*) from cron.job where active` = 38.
- **Ordem:** 0231, depois 0232 (independentes; uma transação por arquivo). **Dados alterados:** nenhum.
- **Validação:** `scripts/nivelamento/comparar.mjs banco` com `MAX_MIGRATION=0232` (diferenças = só as 2 funções, aceitas); permissões de execução inalteradas.
- **Sucesso:** impressão digital igual à do repositório até 0232; sem anomalia nova nas rotinas; páginas públicas de casas e a tela de indicação abrem (leitura).
- **Reversão:** `0232_rollback.sql`, depois `0231_rollback.sql` (provada idêntica ao 0230).

### G2 — 0234 + 0235 + `account-recovery`, `platform-billing`, `purge-files` (+ validação Stripe)
- **Pré-requisitos:** export de segurança; **execução real do validador Stripe TESTE verde** (`VALIDACAO_STRIPE_TESTE_IDEMPOTENCIA.md` §6, ação do proprietário) — condição para publicar `platform-billing`; instantâneo das fontes hospedadas das 3 funções; `payments_enabled` segue desligado.
- **Pré-checks:** inexistência de `cron_call_edge`, `platform_auto_attempt_resumed`, `cron_edge_*`; exportar `cron.job` e conferir com `comparar_cron.mjs`; versões hospedadas = v10/v40/v15.
- **Ordem:** (1) 0234 e 0235 **na mesma janela**, 0234 primeiro; (2) `purge-files`; (3) `account-recovery`; (4) `platform-billing` por último; esperar uma rodada das rotinas entre (1) e (2).
- **Dados alterados:** nenhum de produto; 3 tabelas de controle novas (vazias) e 8 rotinas reagendadas por nome (frequência diária preservada).
- **Validação:** `comparar_cron.mjs` (nome, agenda, comando das 38); `admin_cron_edge_status()` com as 6 rotinas e resposta registrada; `comparar.mjs funcao` das 3; 24 h de observação de `cron_edge_anomalies`.
- **Sucesso:** 0 anomalias por timeout em 24 h; 6 rotinas ok; funções idênticas ao repositório; nenhuma cobrança duplicada (nenhuma é esperada com a cobrança real desligada).
- **Reversão:** `0235_rollback.sql`, depois `0234_rollback.sql`; republicar as fontes salvas das 3 funções (ordem inversa).

### G3 — 0233 (saúde do cron leve) — **condicionada à sua decisão**
- **Decisão pendente:** por quanto tempo reter o histórico do cron. A migration não apaga histórico; a decisão define se haverá limpeza posterior.
- **Pré-requisitos:** export; decisão registrada. **Pré-check:** definição antiga de `health_cron`. **Validação:** `health_cron()` com o mesmo formato e mais rápida (alvo < 0,5 s; hoje 1,8 s); cartão "Saúde da plataforma" sem erro. **Sucesso:** formato idêntico, tempo menor. **Reversão:** `0233_rollback.sql`. **Natureza:** adiável.

### G4 — 0236 + 0237 (desempenho; baixa prioridade)
- **Pré-requisitos:** export **incluindo `house_rewards`** (a 0236 indexa essa tabela); autorização. **Recomendação do CTO: adiar até ~30 dias de tráfego** (a maior tabela tem 34 linhas; promover hoje não traz benefício mensurável).
- **Pré-checks:** `pg_policies` das 6 tabelas; `pg_indexes` sem os 18 `*_fk`; `member_owns_due` inexistente.
- **Ordem:** 0236, depois 0237. **Dados alterados:** nenhum.
- **Validação (somente leitura; sem usuários de teste no hospedado):** `pg_policies`/`pg_indexes`; `has_function_privilege` de `member_owns_due` (anon = falso, authenticated = verdadeiro); assessor do Supabase: 0 "políticas permissivas múltiplas" e 22 FKs restantes; telas de eventos, serviços, equipe e lista de espera abrem para o dono e para visitante.
- **Sucesso:** assessor como acima; nenhum acesso do dono/equipe perdido (o teste local cobre os papéis; no hospedado, só leitura).
- **Reversão:** `0237_rollback.sql`, depois `0236_rollback.sql`.

### G5 — funções independentes: `support-admin`, `push-notify`, `assistant-chat`, `conecta`
Sem migration. Pré-requisito: autorização e instantâneo das fontes. Validação: `comparar.mjs funcao`; `assistant-chat` com medição de custo no primeiro mês. Reversão: republicar a fonte salva. Risco baixo; benefício: endurecimento (2), custo (1), conteúdo (1).

## 5. O que o plano NÃO cobre (bloqueio real; nada simulado como homologado)
Aplicar/publicar; planos pagos (backup gerenciado, fim da pausa); pagamentos reais; teste de vídeo em 3 dispositivos; parecer jurídico; teto de IA no OpenRouter; homologação com PostgREST/GoTrue reais.

## 6. SEQUÊNCIA DEFINITIVA de promoção (0231–0242, #424 + #425) — substitui a ordem sugerida do §4
**Estado:** tudo implementado e provado em banco descartável e com o código Edge real contra o banco real (`verify_cadeia_0231_0242`, `verify_edge_x_banco`, `verify_0238`…`verify_0242`, `verify_rollback_0238_0242`, `backup_restore_local`). **Nada aplicado nem publicado.** Cada etapa abaixo é uma autorização separada do proprietário; os grupos G1–G5 do §4 dizem O QUE cada migration/função faz, esta seção diz EM QUE ORDEM.

### 6.1 Fatos que determinam a ordem (verificados no código, não presumidos)
- **Cada merge na `main` publica o front na Vercel de produção; as funções só publicam a partir da `main`** (`deploy-functions.yml`). Logo as funções novas só existem para publicar DEPOIS do merge da #425 — o front sempre chega antes do backend. Isso é seguro: o único front novo é o painel do segundo fator (`MfaPanel`), que com o banco antigo degrada (`my_mfa_status` ausente = "não exigido"; pedido de recuperação mostra erro amigável) e não altera nada sozinho. A #424 não muda o front.
- **Dependências entre migrations (testadas aplicando sozinhas sobre o schema 0230):** 0238, 0239, 0240 e 0231–0237 são independentes entre si; **0241 exige 0234; 0242 exige 0234 e 0238.**
- **Banco novo com função antiga é seguro:** 0238–0240 só acrescentam (o código antigo nunca altera nem apaga lançamentos; linhas antigas passam a ler modo `desconhecido`). A 0241 com função antiga só marca as execuções como `sem_conclusao` (visível na Saúde), por isso **as 6 funções vêm ANTES da 0241**.
- **Função nova com banco antigo é segura:** `mfa_enforced` ausente = não exigido (igual a hoje); o relatório `cron_run_finish` só roda quando o disparo traz `run_id` (só existe depois da 0241). A exceção é `payments`: sem a 0239/0242, eventos de estorno e contestação respondem 500 (a Stripe repete por até 3 dias; nada é lançado; reprocessa idempotente depois). Aceitável porque a cobrança real continua desligada — por isso `payments` só vai depois das migrations 0238–0239 e a 0242 logo em seguida.
- **Isolamento de ambiente (corrigido nesta revisão):** a 0242 não grava mais endereço de produção. A 0241 passa a montar o endereço das funções a partir do segredo **`edge_base_url`** do cofre de CADA projeto (`https://<ref>.supabase.co`). Sem o segredo, ou com rotina apontando para outro projeto, **nada é enviado** (`erro_envio` visível na Saúde). Um banco local ou de homologação, que não tem o segredo (ou tem o próprio), nunca chama produção. As rotinas antigas da 0234, que trazem a URL de produção por extenso, só funcionam onde `edge_base_url` for o endereço de produção.

### 6.2 Sequência exata (cada linha: o que precisa estar pronto → ação → confirmação → pare/reverta se)
| # | Etapa | Antes (preparado) | Confirmação objetiva | PARE e reverta se |
|---|---|---|---|---|
| 0 | **Merge da #424** (docs, script, texto da 0237; sem efeito de runtime) | checks verdes no SHA; `main` = d7684bc | deploy Vercel `READY`; site abre; `main` = SHA esperado | deploy em erro → *Instant Rollback* da Vercel |
| 1 | **Atualizar a #425 sobre a nova `main`** (resolução do Roadmap 173/174 e hashes do plano, já testados na branch `integracao-424-425`) e **merge da #425** | todos os checks do SHA final verdes | deploy `READY`; login, painel e página de segurança abrem; nenhuma chamada falha com o banco antigo (console sem erro além do aviso do segundo fator) | erro de runtime no front → *Instant Rollback* para o deploy anterior |
| 2 | **Preparação hospedada (sem alterar dados):** export de segurança (§ backup do `PLANO_DE_REVERSAO_E_INCIDENTES.md`); salvar a fonte de cada função (`get_edge_function`); `comparar.mjs`/`comparar_cron.mjs` guardados; criar no cofre o segredo `edge_base_url` = endereço do projeto de produção | autorização; janela sem deploy em andamento | `select count(*) from vault.decrypted_secrets where name='edge_base_url'` = 1; 38 rotinas ativas (linha de base) | contagem de rotinas diferente da linha de base → investigar antes de seguir |
| 3 | **G1: 0231 → 0232** | etapa 2 | impressão digital = repositório até 0232 | qualquer diferença além das 2 funções → reverter (0232, 0231) |
| 4 | **0238 → 0239 → 0240** (aditivas) | etapa 3 estável | 0238: 57 e 49 linhas com checksum idêntico e `mode='desconhecido'`; UPDATE/DELETE/TRUNCATE nos livros recusados; 0239/0240: funções existem e `mfa_enforcement` = desligada; `is_admin()` do dono continua verdadeiro **sem** aal2 | checksum dos livros mudou ou a contagem diverge → reverter 0240, 0239, 0238 (arquivam, não apagam) |
| 5 | **G2-banco: 0234 → 0235** (mesma janela; 0233 só se o proprietário decidir a retenção) | validador Stripe TESTE verde (condição do G2) | `comparar_cron.mjs` das 38 rotinas igual; `admin_cron_edge_status()` com 6 rotinas | rotina com nome/agenda diferente → reverter 0235, 0234 |
| 6 | **Funções, uma por vez** (workflow `deploy-functions`, a partir da `main`): `purge-files` → `account-recovery` → `support-admin` → `video` → `platform-billing` → `payments`; esperar uma rodada das rotinas entre elas | etapas 4 e 5 concluídas; fonte anterior salva | `comparar.mjs funcao` igual ao repositório; resposta 401/403 sem segredo e 200 com; Saúde sem anomalia nova em 1 rodada | erro 5xx novo ou anomalia → republicar a fonte salva (ordem inversa) |
| 7 | **0241** (resultado por execução) | as 6 funções publicadas; `edge_base_url` presente | disparo manual de uma rotina: `executando` → `ok` com `processed`; nenhuma `sem_conclusao`; 1 disparo por minuto | execução ficando `sem_conclusao` ou `erro_envio` → reverter 0241 (arquiva o histórico) |
| 8 | **0242** (Connect: estorno parcial, comissão, contestação, rotina diária) | `payments` já publicada; 0234 e 0238 aplicadas | funções criadas; `payments-reconcile` agendada (`50 */2 * * *`) com endereço relativo; primeira rodada devolve `status:ok` e fecha o ciclo | rodada com `incomplete` repetida por 3 dias, ou divergência `modo_incompativel` em TEST → desativar a rotina e reverter 0242 (arquiva `payment_disputes` e o cursor) |
| 9 | **Stripe TEST** (roteiro em `HOMOLOGACAO_API_REAL_LOCAL.md`): registrar o endpoint Connect TEST e executar todos os cenários | etapas 6–8; chave TEST autorizada | todos os cenários da tabela com o resultado esperado e `livemode` batendo | qualquer lançamento sem `balance_transaction`, duplicado ou de outro modo → **bloqueia a abertura pública** |
| 10 | **MFA:** cadastrar o 1º segundo fator (TOTP) real, testar acesso e recuperação, e só então ligar `mfa_enforcement` | Auth do projeto com MFA/TOTP habilitado (configuração hospedada) | dono em aal2 opera; sem aal2, ações de dinheiro e administração são recusadas | dono sem acesso → desligar a chave (única ação do dono em aal2) / recuperação em 24 h |
| 11 | **G4: 0236 → 0237** | só depois de ~30 dias de tráfego (recomendação do §4) | assessor do Supabase como no G4 | — |

Entre as etapas 3–8: esperar ≥ 1 h de rotinas sem anomalia (`cron_edge_anomalies` sem linha nova) e conferir `select * from ledger_divergencias where created_at > <início>` = vazio (qualquer divergência nova interrompe).
**Regra geral de reversão:** migration → `rollback/NNNN_rollback.sql` na ordem inversa (provada devolver o schema de 0230 e preservar todo o histórico em tabelas `*_arquivo_NNNN`; reaplicar restaura); função → republicar a fonte salva; front → *Instant Rollback* da Vercel; dados apagados ou corrompidos → restauração (backup), não reversão.

### 6.3 O que ainda IMPEDE a abertura pública (e o que não impede)
**Impede:** (a) etapas 3–8 não executadas; (b) Stripe TEST não homologada (etapa 9); (c) segundo fator real cadastrado e testado (etapa 10); (d) backup com RPO definido e prova de restauração hospedada (`PLANO_DE_REVERSAO_E_INCIDENTES.md`); (e) decisões do proprietário já registradas como pendentes (retenção do histórico do cron, Termos/parecer jurídico, preços).
**Não impede:** G4 (0236/0237), contenção dos 181 Previews antigos (risco de Preview acessar produção já reduzido pelas novas construções; contenção preparada, só com autorização), `assistant-chat`/`conecta` (opcionais).
