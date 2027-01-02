# Plano único de promoção — migrations 0231–0237 e funções de borda (19/12/2026)

Estado: **preparado, NADA aplicado ou publicado.** Cada grupo abaixo é uma **autorização independente** do proprietário; autorizar um não autoriza outro. Este documento é a visão de conjunto; os pacotes parciais (`PLANO_APLICACAO_0231_0232_0233.md`, `PACOTE_PROMOCAO_0234.md`, `DOSSIE_MIGRATION_0231.md`) continuam valendo como detalhe.
Base: `main` após a #423; banco hospedado = schema da migration **0230** (77 migrações; impressão digital por objeto idêntica ao repositório até a 0230; `house_is_hidden` md5 `b4753f5b…`).
**Não se promove para "diminuir a diferença numérica".** Cada item entra por mérito (coluna "Natureza") e por autorização.

## 1. As migrations, uma a uma
| Nº | Objeto | Natureza | Essencial? | Depende de | Reversão | Provas (sobre a `main`) |
|---|---|---|---|---|---|---|
| 0231 | `house_is_hidden` (casa de conta excluída some da rede) | **correção funcional latente** (privacidade; hoje compensada por outras regras) | recomendada antes do lançamento; não urgente | nada | `0231_rollback.sql` | `verify_0231`, `verify_cadeia` |
| 0232 | `referral_on_first_login` (limite mensal de indicação sem corrida) | **correção funcional** (regra comercial; risco médio-baixo de extrapolar o limite sob simultaneidade) | recomendada antes de divulgar indicação | nada | `0232_rollback.sql` | `verify_0232`, `verify_cadeia` |
| 0233 | `health_cron` leve | **desempenho/carga** (1,8 s × 4.337 chamadas) | **substituída pela 0241 — não aplicar** | nada (a retenção do histórico é proposta separada e adiada; não bloqueia) | `0233_rollback.sql` | `verify_0233` |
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
| 0238 | `f592aebaeae61c4d` | `8ecbe875e188ff97` |
| 0239 | `4479c7336e7c654c` | `8415d8e4ec057a1e` |
| 0240 | `3d1511096d4dfce1` | `a7eca88b17e595b6` |
| 0241 | `bbe936baa60a82be` | `29e5d33b52c26da1` |
| 0242 | `dc2163d8f7c85722` | `84056a068f58bf3c` |
| 0243 | `93928e01d5019298` | `f21baffe34bdc069` |
| 0244 | `0f27e0e665762bb5` | `968ca175ce38b47b` |
| 0245 | `b80002c897326323` | `f3d854dd075edcb1` |
| 0246 | `71b93ce330a2904a` | `671d7014e06342cc` |
| 0247 | `36c6ed3f56170bbc` | `4bb57a7da141a83c` |
| 0248 | `0b0a1356b68e8bb9` | `87b0b55001be8ec4` |
| 0249 | `4bce85cdcba5b48c` | `52fdae3318412e73` |
| 0250 | `3031031c1e841067` | `a0ff762403349277` |
| 0251 | `e3a9d5199f7b0e3c` | `ea4c8eccbe96b4df` |
| 0252 | `f1de587d1e2eba5c` | `48ef8ec095d8603c` |
| 0253 | `29157f96ef06ca2d` | `350e29ca94bbb39d` |
| 0254 | `7b8fdd08531a5cbd` | `a461730b798eb517` |
| 0255 | `9a271860f976044b` | `b406490027ab12dc` |
| 0256 | `0fe585576b397aed` | `603a8357388175d5` |
| 0257 | `acc2b83e2b51f77d` | `3fd6d314fd6ec216` |
| 0258 | `6ad2394167e68461` | `1d1afc77d7584611` |
| 0259 | `4bb9a6e85f9120b0` | `afe641281ff2e8b5` |
| 0260 | `6aff5210f4e18b12` | `8ecbacfa1e29e59d` |
| 0261 | `9c3e17f1cfdd8560` | `48fe91b401cb9870` |
| 0262 | `9d689730cc159df1` | `32e45f92f1f4bda6` |
**0239 e 0242 corrigidas em 24/12/2026, antes de qualquer aplicação hospedada:** os identificadores reais do Stripe são `re_…`/`pyr_…` (reembolso de cartão / de Pix e outros meios) e `fr_…` (devolução de comissão). A versão anterior só aceitava `re_…` e `fre_…` (prefixo que não existe) e recusaria todo estorno parcial com comissão e todo estorno de Pix. Evidência: objetos reais do Stripe TEST. Use só os hashes acima.
(O hash de 0235 que constava em `PACOTE_PROMOCAO_0234.md` estava defasado; corrigido.)

## 2. As nove funções de borda à frente do hospedado (conferido em 24/12/2026, fonte a fonte)
Hospedada = versão no Supabase hoje; repositório = pasta `supabase/functions/<slug>` da `main` (hash do conjunto de arquivos e commit que a alterou). Só `send-email` (7) está idêntica; `stripe-check` e `asaas-sandbox-check` são inertes (exclusão depende de autorização).
| Função | Hospedada | Repositório (commit; hash do conjunto) | O que mudou | Migration exigida | Compatível com o schema 0230? | Risco funcional | Segurança | Precisa promover? |
|---|---|---|---|---|---|---|---|---|
| `payments` | v37 → v39 | `1ba491d2…` (no ar desde 30/12, 0259) | **26/12: dois toques em pagar em segundos diferentes levam à mesma página, sem erro**; fechamento financeiro do Connect (parciais, disputas, conciliação); prova de modo; **reembolso total depois de parcial devolve o restante** (24/12: a versão hospedada trata um parcial feito no painel do Stripe como se fosse o total); **26/12: o cancelamento pelo cliente conclui o registro na hora, sem depender do aviso do Stripe**; **27/12: quem pagou, com o aviso perdido, e não voltou ao app é confirmado pela rotina de 10 minutos e pela conciliação diária** | **0242** | não: exige a 0242 (P8) | **o mais sensível** | melhora | **sim, P8** |
| `video` | v18 | `f35e8d04…` (no ar desde 02/01/2027, #488 `819afaf`: folga na lotação do Daily e hora de saída pela duração, ROADMAP 220; anterior, `b30b4dcc…`) | relatório de conclusão da rotina | nenhuma (0241 aproveita) | sim | baixo | neutra | sim, P7 |
| `account-recovery` | v10 | #420 `f8731d3`; `1aab49d9…` | link de confirmação derivado do pedido por HMAC; chaves de idempotência estáveis | **0235** (aviso de segurança idempotente por pedido) | **sim**: no 0230 `sec_event_push` ignora o `req` extra | baixo; sem 0235 o aviso pode duplicar numa repetição (como hoje) | melhora | sim, **após 0234+0235** |
| `platform-billing` | v40 → v42 | #420 `f8731d3`; `39ea6da5…` (no ar desde 30/12, 0259) | **26/12: o cartão cadastrado é guardado também pelo aviso assinado do provedor (antes, fechar a página sem voltar ao app perdia o cadastro); a cobrança automática validada no V1 não mudou**; busca do PaymentIntent anterior antes de recobrar; baixa adiada em falha passageira | **0235** (`platform_auto_attempt_resumed`, guarda da tentativa N+1) | **sim**: sem a RPC assume "retomada" (conservador) | **o mais sensível (cobrança)**; isolado, sem 0235, faz uma busca extra no Stripe por tentativa e, se a busca falhar, **não cobra naquela rodada** (atraso, nunca dobro) | neutra | sim, **após 0235 e após a validação Stripe TESTE** |
| `purge-files` | v15 | #419+#420 `f8731d3`; `cf92cf7e…` | `runPurge` extraído; segredo em tempo constante | nenhuma | sim | baixo | melhora | sim (independente) |
| `support-admin` | v18 | #419 `6212f50`; `02c64f89…` | segredo em tempo constante | nenhuma | sim | baixo | melhora | sim (independente) |
| `push-notify` | v20 | #419 `6212f50`; `98e7c324…` | idem | nenhuma | sim | baixo | melhora | sim (independente) |
| `assistant-chat` | v67 | `3d2403d3…` (no ar desde 02/01/2027, #486 `9c98c3f`: nem promete nem nega resultado, dias fechados; anterior, v66: #485 `cddd08f`, `e1951480…`) | prefixo estável para cache do provedor; saudação sem "da casa Casa…"; **26/12: orçamento da IA, reserva antes de cada chamada** | 0251 para valer o teto; sem ela, limites antigos | sim | baixo | neutra | **sim, P7: sem ela a IA segue sem teto no nosso lado** |
| `conecta` | v39 → v41 | #398 `c6ab71a`; `c6725434…` (no ar desde 30/12) | base de conhecimento "Visitas e interesse"; **26/12: a versão hospedada orienta errado sobre a troca de plano ("é feita com a equipe") e cita nomes antigos de plano** | nenhuma | sim | baixo | neutra | **sim, P7** |

**Versão exata do cliente (24/12/2026):** todas as funções importavam `supabase-js@2` flutuante (cada publicação poderia trazer outra versão); agora `2.118.0` exata (`payments` e `platform-billing` seguem em `2.45.4`).
**Publicação isolada que causaria incompatibilidade:** fora a `payments` (exige a 0242), nenhuma quebra contra o schema 0230. Duas ficam **abaixo do desenho** sem a 0235 (`account-recovery`, `platform-billing`); por isso entram **depois** das migrations. Nenhuma migration exige função nova (a 0234 usa as mesmas chamadas). Sentido inverso: a 0235 sobre as funções atuais é compatível (pré-flight da #420).
**Integração com a #425 (fechamento técnico, migrations 0238–0242):** os hashes de `account-recovery`, `platform-billing`, `purge-files` e `support-admin` acima são os do repositório DEPOIS da #425 (a #425 alterou essas quatro funções e a `payments`; `push-notify`, `assistant-chat` e `conecta` seguem iguais). O plano de 0231–0237 continua válido e independente (`verify_cadeia_0231_0237`); as migrations 0238–0242 e a publicação das funções alteradas por elas formam um pacote à parte, que exige autorização específica (ordem definitiva em §6: as cinco funções antes; 0241 → `payments` → 0242 numa janela única).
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
- **Pré-requisitos:** export de segurança; **execução real do validador Stripe TESTE verde (V1; só roda a partir da `main`, portanto DEPOIS do merge da #425 — ver §6.2)** (`VALIDACAO_STRIPE_TESTE_IDEMPOTENCIA.md` §6, ação do proprietário) — condição para publicar `platform-billing`; instantâneo das fontes hospedadas das 3 funções; `payments_enabled` segue desligado.
- **Pré-checks:** inexistência de `cron_call_edge`, `platform_auto_attempt_resumed`, `cron_edge_*`; exportar `cron.job` e conferir com `comparar_cron.mjs`; versões hospedadas = v10/v40/v15.
- **Ordem:** (1) 0234 e 0235 **na mesma janela**, 0234 primeiro; (2) `purge-files`; (3) `account-recovery`; (4) `platform-billing` por último; esperar uma rodada das rotinas entre (1) e (2).
- **Dados alterados:** nenhum de produto; 3 tabelas de controle novas (vazias) e 8 rotinas reagendadas por nome (frequência diária preservada).
- **Validação:** `comparar_cron.mjs` (nome, agenda, comando das 38); `admin_cron_edge_status()` com as 6 rotinas e resposta registrada; `comparar.mjs funcao` das 3; 24 h de observação de `cron_edge_anomalies`.
- **Sucesso:** 0 anomalias por timeout em 24 h; 6 rotinas ok; funções idênticas ao repositório; nenhuma cobrança duplicada (nenhuma é esperada com a cobrança real desligada).
- **Reversão:** `0235_rollback.sql`, depois `0234_rollback.sql`; republicar as fontes salvas das 3 funções (ordem inversa).

### G3 — 0233 (saúde do cron leve) — **SUBSTITUÍDA pela 0241 (23/12/2026): não aplicar** (a 0241 redefine `health_cron()`; aplicar a 0233 depois dela seria regressão; independe da retenção do histórico — `PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §3.2a)
- **Decisão pendente:** por quanto tempo reter o histórico do cron. A migration não apaga histórico; a decisão define se haverá limpeza posterior.
- **Não há o que aplicar nem reverter.** A 0241 (P8) entrega a mesma leitura leve e mais; o arquivo fica no repositório só por histórico. **Proibido** aplicar a 0233 depois da 0241 e rodar `0233_rollback.sql` com a 0241 ativa. Verificação (somente leitura): `pg_get_functiondef('public.health_cron()'::regprocedure) like '%cron_edge_runs%'` = true depois da 0241. Mecanismo de bloqueio e alternativas: `PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §3.2a.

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
**Sequência canônica (igual nos 4 documentos):** P0 merge #424 → P1 merge #425 → P1b merge da PR única de fechamento #429 → P2 preparação (export, fontes salvas, segredo `edge_base_url`) → P3 validador Stripe TEST da cobrança automática (V1) → P4 migrations 0231+0232 → P5 migrations 0238+0239+0240 → P6 migrations 0234+0235+0243 → P7 funções `purge-files`, `account-recovery`, `support-admin`, `video`, `platform-billing` → P8 JANELA ÚNICA sem espera de rotina: migration 0241 → migration 0242 → publicar `payments` → P9 homologação Stripe TEST Connect (H2) → P10 segundo fator (MFA) → P11 migrations 0236+0237.

**Estado:** tudo implementado e provado em banco descartável e com o código Edge real contra o banco real (`verify_cadeia_0231_0242`, `verify_edge_x_banco`, `verify_0238`…`verify_0242`, `verify_rollback_0238_0242`, `backup_restore_local`). **Nada aplicado nem publicado; nenhum teste Stripe foi executado.** Cada etapa é uma autorização separada do proprietário. Os grupos G1–G5 do §4 dizem O QUE cada migration/função faz; esta seção diz EM QUE ORDEM (se algo do §4 divergir, vale esta seção).

### 6.1 Fatos que determinam a ordem (verificados no código)
- **Cada merge na `main` publica o front na Vercel de produção; as funções só publicam a partir da `main`** (`deploy-functions.yml`). O front sempre chega antes do backend. É seguro: o único front novo é o painel do segundo fator (`MfaPanel`), que com o banco antigo degrada (`my_mfa_status` ausente = "não exigido"). A #424 não muda o front.
- **A #425 contém a #424** (foi atualizada sobre ela): até a #424 ser integrada, o diff da #425 mostra também os arquivos da #424; depois do merge da #424 ele reduz sozinho ao que é só da #425. A #426 é só validação de CI e **nunca é integrada**.
- **0243 (25/12/2026):** exige só a 0238 (recusa sem ela); entra no P6, antes de publicar `platform-billing`. Completa as tarifas do livro da plataforma. Prova: `verify_0243` 28/28.
- **0245 (26/12/2026):** independente das outras; entra no P6. Denúncia de publicação, comentário, serviço, ritual e página; retirada do ar pela moderação, com aviso e contestação; selo de casa verificada; recusa de convite de equipe. Sem ela, o app envia a denúncia como chamado do suporte. A volta arquiva as denúncias e mantém fora do ar o que foi retirado.
- **0246 (26/12/2026):** só leitura; entra no P6. Extrato da casa com o nome de cada venda. Sem ela, o app monta o extrato pelo livro-razão, sem o nome do cliente. Prova das duas: `verify_0245_0246` 49/49.
- **0247 (26/12/2026):** entra no P6, depois da 0246. Tarefas no CRM, passar a conversa a um colega, salvar publicação, um aviso de atraso ao cliente por pedido e descarte do CPF/CNPJ no fim do prazo. Cria 2 rotinas (`late-orders-notice`, a cada 15 minutos; `purge-crm-and-tax-ids`, diária): o total ativo passa de 38 para 40. Pedido atrasado há mais de 3 dias não gera aviso quando a rotina começa. Sem ela, os botões novos não aparecem. Prova: `verify_0247`.
- **0248 (26/12/2026):** entra no P6, por último; exige a 0245 e a 0247 (recusa sem elas). Completa "Baixar meus dados" (LGPD, art. 18). Só leitura. Prova: `verify_0248` 13/13.
- **0249 (26/12/2026):** entra no P6; exige a 0247. Exclusão de conta sem restos e guarda do CPF/CNPJ até o fim do quinto ano seguinte ao do último movimento, suspensa enquanto houver fatura, reembolso, contestação ou chamado aberto. Prova: `verify_0249` 23/23, com varredura de todas as tabelas.
- **0250 (26/12/2026):** entra no P6. A regra de visibilidade da casa, aplicada a cada linha lida, fica cerca de 9 vezes mais rápida, com as mesmas respostas. Uma função só, sem mudar política, permissão ou dado. Prova: `verify_0250` 9/9.
- **0251 (26/12/2026):** entra no P6, por último. Orçamento da IA: 5 tabelas e 9 funções novas, só para o servidor e o dono; nenhuma tabela existente muda. Sem efeito até `assistant-chat` e `conecta` serem publicadas (janela B); publicadas antes dela, seguem com os limites antigos. Reversão apaga só o histórico de consumo da IA. Prova: `verify_0251` 37/37.
- **0252 (27/12/2026):** entra no P6, por último. Corrige o livro de quem paga depois do prazo e recebe tudo de volta: antes só a saída era lançada, e o extrato da casa ficava negativo. Muda duas funções de confirmação e cria uma; nenhuma tabela. Vale com a `payments` publicada hoje. Nenhum pagamento do banco publicado tinha o defeito em 27/12.
- **0253 (27/12/2026):** entra no P6, depois da 0252; não depende dela. Data de criação e campos do servidor deixam de ser graváveis pelo app (mensagem com data falsa, publicação fora da conta do mês); limites contra envio em massa; a casa que muda data ou formato de ritual vendido avisa quem comprou, e não consegue jogar a data para o passado; lembretes de compromisso (1 dia e cerca de 1 hora antes) dentro da rotina de 15 minutos que já existe. Nenhuma tabela e nenhuma rotina nova. O site publicado funciona com e sem ela.
- **0254 (27/12/2026):** entra no P6, por último; exige a 0251. Classifica cada uso da IA (conversa, venda, encaminhada, descartada, falha, ajuda, teste), guarda os tokens de cache e dá ao dono o relatório por casa, funcionalidade e modelo. Troca a assinatura de `ai_budget_close` com valores padrão: as funções antigas e as novas funcionam com ela, e as novas funcionam sem ela.
- **0261 (APLICADA em 02/01/2027):** só troca `open_conversation`; sem dependência de função nem de site, pode entrar a qualquer hora.
- **0262 (APLICADA em 02/01/2027):** só troca `video_ack`; sem dependência de função nem de site, pode entrar a qualquer hora. Sem ela, a sala de espera não funciona para convidados.
- **0260 (30/12/2026):** só texto do plano Plus; sem dependência de função.
- **0259 (30/12/2026, APLICADA às 12h54; `payments` v39 e `platform-billing` v42 publicadas às 14h38):** aplicar ANTES de publicar `payments` e `platform-billing` (as duas chamam `mfa_required_for`); para reverter, a ordem é a contrária.
- **0258 (30/12/2026, APLICADA em produção às 0h33 de Brasília):** depois da 0240 (lê `mfa_recovery_requests`); reverter antes dela. Só acrescenta a fila do dono e o registro no histórico; não liga nada.
- **0257 (29/12/2026, APLICADA em produção às 18:40 de Brasília):** entra no P8, depois da 0242 (observa `payment_disputes`). Avisa a casa e o dono da contestação, põe o prazo nas centrais de pendências e a situação no extrato. Reverter **antes** da 0242 (a reversão da 0242 recusa enquanto a 0257 estiver ativa).
- **0256 (29/12/2026):** entra no P8, depois da 0242 e independente dela. Só aumenta de 5 para 15 s a espera do aviso no celular.
- **0255 (28/12/2026):** entra no P6, por último. Correção de um defeito da ordem das janelas: a 0252 usa `ledger_house_of_payment`, que só nascia na 0242. Com a janela A aplicada e a C não, confirmar um pagamento depois do prazo dava erro e a devolução automática não acontecia. A 0255 cria a mesma função antes; a 0242 a recria igual, e a reversão da 0242 deixou de removê-la enquanto a 0252 estiver ativa. `verify_0255.mjs` percorre as etapas na ordem do plano e, em cada parada, procura referência a objeto que ainda não existe.
- **0244 (26/12/2026):** independente das outras; entra no P6. O visitante sem conta deixa de receber sinais vazios do tempo real (sem pessoa nem conteúdo, mas revelavam o ritmo de uso e gastavam a cota). Prova: `verify_0244` 10/10 e a fase `tempo-real` contra o servidor real.
- **Dependências entre migrations (testadas):** 0238, 0239, 0240 e 0231–0237 são independentes entre si; **0241 exige 0234; 0242 exige 0234, 0238 e a 0241** (a rotina da 0242 usa endereço relativo, resolvido só pela `cron_call_edge` da 0241). A 0242 **recusa aplicar sem a 0241** (mensagem clara, nada fica pela metade — `verify_0242`). Na reversão, o `0241_rollback.sql` **recusa** enquanto a rotina da 0242 estiver ativa (reverter 0242 primeiro — `verify_rollback_0238_0242`).
- **Banco novo com função antiga é seguro:** 0238–0240 só acrescentam. A 0241 com função antiga só marca as execuções daquela função como `sem_conclusao` (visível, sem dano).
- **Função nova com banco antigo:** `mfa_enforced` ausente = não exigido; `cron_run_finish` só roda com `run_id` (só existe depois da 0241). **Exceção: `payments`** — sem as RPCs da 0242, aviso de estorno/contestação responde 500 e nada é lançado. Por isso, na janela P8, a **0242 vem ANTES de publicar o `payments` novo**: o código hospedado hoje (v37) contra o banco com 0241+0242 foi provado seguro (`verify_payments_antiga_x_banco`, 10/10: estorno total de cobrança antiga fecha uma vez, reentrega ignorada, parcial e contestação não derrubam, rotina roda). Assim não existe intervalo em que um aviso responda 500.
- **Os arquivos que o validador V1 importa mudaram na #425** (`platform-billing/core.js`, `stripeAdapter.js`, `provider.js`, `logic.js`) e o workflow só roda a partir da `main`. Logo V1 só vale **depois** do merge da #425: antes disso ele testaria o código antigo.
- **Isolamento de ambiente:** o endereço das funções vem do segredo `edge_base_url` do cofre de CADA projeto (`^https://[a-z0-9]{10,40}\.supabase\.co$`). Sem o segredo, ou com rotina de outro projeto, **nada é enviado** (`erro_envio`). Banco local/homologação nunca chama produção. As rotinas antigas (0234) trazem a URL de produção por extenso e só funcionam onde `edge_base_url` for o endereço de produção.

### 6.2 Testes Stripe TEST: dois conjuntos diferentes, nenhum executado
| | **V1 — validador prévio da cobrança automática** (`platform-billing`) | **H2 — homologação completa Connect** (webhooks) |
|---|---|---|
| O que prova | cobrança automática do cartão salvo da casa na conta da PLATAFORMA: idempotência após queda, 1 PaymentIntent, 1 baixa (cenários A–G, 20 verificações) | estorno parcial/total, comissão devolvida, contestação, evento de outro modo, conciliação diária — na conta conectada |
| Onde roda | GitHub Actions, workflow `stripe-teste-idempotencia`, **só da `main`**, ambiente `stripe-teste`, segredo `STRIPE_TEST_SECRET` (`sk_test_…`); não toca no Supabase | contra o projeto hospedado já nivelado, com o endpoint de webhook TEST (Connect) registrado e conta conectada de teste |
| Quando | **depois do P1 (merge da #425) e ANTES de 0234/0235 e de publicar `platform-billing`** (P3) | **somente depois do P8** (0242 + `payments` publicados), no P9 |
| Depende de | merge da #425 na `main`; chave de teste e ambiente (ação do proprietário) | 0234, 0238, 0239, 0241, 0242, `payments` publicada; endpoint Connect registrado; chave de teste |
| Critério | 7 blocos A–G PASS, "Conta Stripe em modo TESTE confirmada" | tabela de cenários em `HOMOLOGACAO_API_REAL_LOCAL.md`: todas as linhas com o resultado esperado e `livemode` igual ao da chave |
| Se falhar | **não aplicar 0234/0235 nem publicar `platform-billing`**; me avisar (o log não tem o segredo) | desativar `payments-reconcile`, não ligar cobrança, reverter a 0242 se houver lançamento errado |
Nenhum dos dois substitui a **cobrança real mínima** exigida antes de ligar `payments_enabled`.

**Roteiro executável único (24/12/2026): `FECHAMENTO_TECNICO_2026-12-24.md` §5.** Esta seção guarda o detalhe e o porquê de cada etapa.
**Andamento (23/12/2026, 21:36 UTC): P0 e P1 CONCLUÍDOS** (merges da #424 e da #425; `main` = `66dba2d`, produção no mesmo SHA). Próximo: P2. Preparação consolidada, auditoria de dependências e inventário Vercel: `PREPARACAO_P2_JANELA_HOMOLOGACAO.md`.

### 6.3 Sequência exata (cada linha: pronto antes → confirmação → PARE/reverta se)
| # | Etapa | Antes (preparado) | Confirmação objetiva | PARE e reverta se |
|---|---|---|---|---|
| P0 | **Merge da #424** (docs, script, texto da 0237; sem efeito de runtime) | checks verdes no SHA; `main` = d7684bc | deploy Vercel `READY`; site abre; `main` = SHA esperado | deploy em erro → *Instant Rollback* |
| P1 | **Merge da #425** (já atualizada sobre a #424; inclui `edge_base_url`) | todos os checks do SHA final verdes | deploy `READY`; login, painel e página de segurança abrem sem erro novo no console | erro de runtime → *Instant Rollback* |
| P2 | **Preparação hospedada (sem alterar dados):** export de segurança; fonte hospedada de cada função (`get_edge_function`); `comparar.mjs`/`comparar_cron.mjs` guardados; criar no cofre `edge_base_url` = endereço do projeto de produção | autorização; sem deploy em andamento | `select count(*) from vault.decrypted_secrets where name='edge_base_url'` = 1; 38 rotinas ativas (linha de base) | contagem diferente da linha de base → investigar antes |
| P3 | **V1** (validador prévio) | P1 concluído; ambiente `stripe-teste` e segredo criados pelo proprietário | 20/20 PASS e modo TESTE confirmado | qualquer FAIL → parar aqui |
| P4 | **0231 → 0232** (G1) | P2 | impressão digital = repositório até 0232 | diferença além das 2 funções → reverter 0232, 0231 |
| P5 | **0238 → 0239 → 0240** (aditivas; cada uma aplica sozinha) | P4 estável | 57 e 49 linhas dos livros com checksum idêntico e `mode='desconhecido'`; UPDATE/DELETE/TRUNCATE nos livros recusados; `mfa_enforcement` desligada; dono continua admin **sem** aal2 | checksum/contagem mudou → reverter 0240, 0239, 0238 (arquivam, não apagam) |
| P6 | **0234 → 0235 → 0243 → 0244 → 0245 → 0246 → 0247 → 0248 → 0249 → 0250 → 0251 → 0252 → 0253 → 0254 → 0255** (mesma janela; **a 0233 não entra: foi substituída pela 0241**, ver `PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §3.2a) | **P3 verde** | `comparar_cron.mjs` das 38 rotinas igual; `admin_cron_edge_status()` com 6 rotinas | nome/agenda diferente → reverter 0235, 0234 |
| P7 | **Funções, uma por vez** (`deploy-functions`, a partir da `main`): `purge-files` → `account-recovery` → `support-admin` → `video` → `platform-billing`; esperar uma rodada das rotinas entre elas | P5 e P6 concluídos; fonte anterior salva; V1 verde (para `platform-billing`) | `comparar.mjs funcao` igual ao repositório; 401/403 sem segredo; sem anomalia nova em 1 rodada | 5xx novo ou anomalia → republicar a fonte salva |
| P8 | **JANELA ÚNICA (um operador, sem esperar rotina entre os três):** **0241 → 0242 → publicar `payments`** | pré-checks abaixo | pós-checks abaixo | qualquer pós-check falho → reverter na ordem inversa (republicar o `payments` anterior, 0242, 0241) |
| P9 | **H2** — registrar o endpoint Connect TEST e executar a tabela de cenários | P8 concluído e estável; chave TEST autorizada | todas as linhas da tabela com o esperado | lançamento sem `balance_transaction`, duplicado ou de outro modo → **bloqueia a abertura pública** |
| P10 | **MFA:** cadastrar o 1º TOTP real, testar acesso e recuperação, e só então ligar `mfa_enforcement` | Auth com MFA/TOTP habilitado | dono em aal2 opera; sem aal2, ações de dinheiro/administração recusadas | dono sem acesso → desligar a chave / recuperação em 24 h |
| P11 | **0236 → 0237** (G4) | só depois de ~30 dias de tráfego | assessor do Supabase como no G4 | — |
Entre P4 e P8: ≥ 1 h de rotinas sem anomalia (`cron_edge_anomalies` sem linha nova) e `ledger_divergencias` sem linha nova desde o início.

**P8 — por que nessa ordem (corrigida em 23/12/2026 após a leitura dos endpoints reais).**
- **0241 → 0242 → publicar `payments`.** A 0242 depende da 0241 (6.1). O `payments` NOVO sem a 0242 responderia 500 a aviso de estorno; já o `payments` HOSPEDADO (v37) com 0241+0242 funciona normalmente (`verify_payments_antiga_x_banco`, 10/10). Então, entre a 0242 e a publicação, **não existe intervalo de incompatibilidade**: o código antigo continua tratando `charge.refunded` como hoje e ignora o que não conhece.
- Único efeito esperado: se uma rotina do `payments` disparar entre a 0241 e a publicação, termina `sem_conclusao` (sem dano; a próxima rodada fecha). A rotina `payments-reconcile` (`50 */2`) com o `payments` antigo só roda a varredura comum.
- **Endpoints Stripe reais que alcançam o `payments` (leitura somente-leitura em 23/12/2026, só modo TESTE; nenhum endpoint LIVE existe):** `we_1UVcxm…` (conta "Ilê Conecta", endpoint de aplicação Connect) e `we_1UVeHi…` (conta "Área restrita", sandbox), ambos para `/functions/v1/payments`, ambos com `checkout.session.completed|async_payment_succeeded|async_payment_failed|expired` e `charge.refunded`. **Nenhum recebe `refund.*` nem `charge.dispute.*`.** Na janela só `charge.refunded` de cobranças antigas pode chegar, e ele é tratado pelo código que estiver publicado, sem 500 em nenhuma ordem da janela. Outro endpoint, `we_1Ub8jX…`, aponta para `platform-billing` (checkout + `payment_intent.succeeded`). Estado dos eventos no banco hospedado: 22 recebidos entre 28/10 e 15/11, **0 sem processar**; 6 `charge.refunded`; nenhuma entrega com falha na Stripe (consulta `delivery_success=false` vazia nas duas contas).
- **Descoberta e correção:** havia DOIS endpoints (conta principal e sandbox) para a mesma função, mas `STRIPE_WEBHOOK_SECRET` guardava UM segredo, então os avisos de um deles falhariam na assinatura. Agora o `payments` aceita uma lista de segredos separada por vírgula (até 5), que também permite trocar o segredo sem parada (`tests/payments-fn.test.mjs`). **Ação do proprietário (secret hospedado):** pôr os segredos de assinatura dos endpoints que ficarem ativos, separados por vírgula, antes de H2.
- **Pré-check de P8:** executar `supabase/ops/p8_precheck.sql` (somente leitura; provado em `verify_ops_p8`) — todas as linhas `ok = true`: 0234/0238/0239/0240 aplicadas, `edge_base_url` com o formato do projeto, `cron_secret` presente, 0241/0242 ainda ausentes, 0 eventos sem processar, MFA exigido ainda desligado. Anotar a linha de base de rotinas ativas e dos livros (57 e 49).
- **Pós-check de P8 (em até 15 min e de novo 30 min depois):** `supabase/ops/p8_poscheck.sql` (somente leitura) todas as linhas `ok = true`; mais: disparo manual de uma rotina `executando` → `ok`; `payments` responde 401 sem segredo; primeira rodada de `payments-reconcile` com `status:ok`.

### 6.4 Eventos de estorno e contestação de cobranças ANTIGAS, e entregas pendentes da Stripe
- **Cobranças novas estão desligadas; as antigas continuam existindo.** Estorno ou disputa de cobrança antiga é lançado como as novas (a prova do modo vem do evento e da Stripe, não do histórico: as linhas antigas leem `desconhecido` e continuam intactas) — provado em `verify_edge_x_banco` (cobrança de 400 dias, entrega que falha e é reentregue, disputa recuperada pela conciliação) e, para o código hospedado hoje, em `verify_payments_antiga_x_banco`.
- **H2 exige ampliar os endpoints (ação do proprietário, só no P9):** hoje nenhum endpoint recebe `refund.*` nem `charge.dispute.*`. Lista final por endpoint: `we_1UVcxm…` (Connect → `payments`) acrescentar `charge.refund.updated`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`; `we_1Ub8jX…` (plataforma → `platform-billing`) acrescentar `charge.refunded` e a mesma lista; `we_1UVeHi…` (sandbox "Área restrita"): **não remover**. **Correção de 29/12/2026:** é ele que o `payments` publicado usa, e foi ampliado junto com `we_1Ub8jX…`; `we_1UVcxm…` é de uma conta sem uso e ficou como estava. Antes de ampliar, `payments` novo e 0242 precisam estar publicados (P8), senão os novos eventos responderiam 500.
- **A Stripe repete:** modo LIVE até 3 dias com espera crescente; modo TESTE só 3 tentativas em poucas horas. Reenvio manual: Dashboard (Resend, até 15 dias) ou `stripe events resend <evt> --webhook-endpoint=<we_>` (até 30 dias). Lista dos não entregues: `GET /v1/events?delivery_success=false` (últimos 30 dias). O processamento é idempotente: reentrega ou duplicata não lança duas vezes (provado).
- **Monitorar (a cada 15 min na primeira hora após P8, depois 1×/dia na primeira semana):** (a) `select id, type, received_at, attempts, left(error,120) from stripe_events where processed_at is null and received_at > now() - interval '3 days' order by received_at` — esperado vazio 30 min após P8 (já é uma linha do pós-check); (b) Stripe: entregas com falha dos endpoints; (c) `payment_reconcile_state`: último ciclo concluído há menos de 26 h; (d) `ledger_divergencias` sem tipo novo; (e) `admin_cron_edge_status()`.
- **Recuperar:** 1) reenviar pela Stripe os eventos da consulta (a); 2) se já passou do reenvio ou da janela de TESTE, a **conciliação diária recupera sem aviso**: o primeiro ciclo olha **3 dias para trás** (ciclos seguintes são contíguos, até 30 dias) e cobre todas as contas elegíveis, inclusive as de cobrança antiga; 3) fora disso (mais de 3 dias sem ciclo), consultar estornos e disputas da conta pela API e rodar a conciliação por cobrança — nunca editar o livro (é imutável).

### 6.5 O que ainda IMPEDE a abertura pública
**Impede:** (a) P4–P8 não executadas; (b) V1 e H2 não executadas; (c) segundo fator real testado (P10); (d) backup com RPO definido e prova de restauração hospedada (`PLANO_DE_REVERSAO_E_INCIDENTES.md`); (e) decisões do proprietário pendentes (retenção do histórico do cron, Termos/parecer jurídico, preços); (f) cobrança real mínima antes de ligar `payments_enabled`.
**Não impede:** P11 (0236/0237), contenção dos previews antigos (preparada, só com autorização). **`assistant-chat` e `conecta` passaram a impedir em 26/12:** é nelas que o orçamento da IA age.
