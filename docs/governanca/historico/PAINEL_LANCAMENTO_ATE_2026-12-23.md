# Painel de lançamento — 19/12/2026

> **Histórico.** O painel vigente é `../PAINEL_LANCAMENTO.md`; o roteiro e o fechamento, `../FECHAMENTO_TECNICO_2026-12-24.md`. Nada aqui deve ser usado como estado atual.

Classificação: **L** = concluído/concluível localmente · **E** = depende de serviço ou teste externo · **P** = plano pago · **A** = autorização específica de produção.

## Pronto para promoção (preparado, não aplicado)
| Item | Pacote | Classe |
|---|---|---|
| 0231 (casa de conta excluída some da rede) + 0232 (indicação sem corrida) | `PLANO_APLICACAO_0231_0232_0233.md`, `DOSSIE_MIGRATION_0231.md`, ensaio local com reversão idêntica | A |
| 0233 (saúde do cron leve) | **substituída pela 0241 (não aplicar)**; não depende da retenção do cron (§3.2a do `PREPARACAO_P2_…`) | — |
| **0234 + 0235 (rotinas de borda robustas e sem efeito duplicado)** | `PACOTE_PROMOCAO_0234.md`, `AUDITORIA_IDEMPOTENCIA_ROTINAS.md`, `verify_0234` 50/50, `verify_idempotencia_rotinas` 52/52, reversões testadas | A |
| Publicação `account-recovery`, `platform-billing`, `purge-files` (idempotência: link derivado, busca da cobrança anterior) | `AUDITORIA_IDEMPOTENCIA_ROTINAS.md` §3–4; validar a busca do Stripe em modo TESTE antes | A |
| Publicação `assistant-chat` (cache de prefixo, #411) | `PLANO_PUBLICACAO_ASSISTANT_CHAT.md` | A |
| Publicação `conecta` (base de conhecimento com "Visitas e interesse") | `knowledge.js` versionado | A |
| Publicação de `push-notify`, `purge-files`, `support-admin` (comparação de segredo em tempo constante) | `AUDITORIA_SEGURANCA_2026-12-19.md` §3 | A |
Ordem sugerida de promoção: export de segurança do proprietário → 0231+0232 → 0234+0235 → funções (assistant-chat, conecta, as 3 endurecidas) → (a 0233 foi substituída pela 0241 em 23/12 e não é aplicada). Cada passo com reversão no pacote.

## O que bloqueia o lançamento de fato
1. **Planos pagos (P):** Supabase Free pausa o projeto após 1 semana de inatividade e não tem pausa evitável por garantia (ver `HEARTBEAT_SUPABASE.md`); o heartbeat é camada preventiva. Backup diário gerenciado e restauração a um ponto no tempo são recursos do plano Pro (confirmar no painel, como em `PREPARACAO_LANCAMENTO.md`); sem eles, a recuperação depende de export manual. Vercel: os termos do plano gratuito (Hobby) limitam uso comercial; para cobrar clientes, conferir os termos vigentes e contratar o plano adequado. Decisão e contratação do proprietário.
2. **Pagamentos reais (E+A):** conta e webhooks de produção, teste ponta a ponta com valor real mínimo, ativar `payments_enabled`. Hoje só modo TESTE.
3. **Teste de vídeo com 3 dispositivos (E):** `ROTEIRO_TESTE_VIDEO.md`; resposta do advogado sobre vídeo pendente (`MENSAGEM_ADVOGADO_VIDEO_2.md`).
4. **Teto de gasto de IA no provedor (E):** limite mensal no OpenRouter; o cache de prefixo (#411) reduz custo mas não foi medido porque não está publicado.
5. **Limpeza controlada dos dados de teste (A):** 2 reservas de outubro; fazer na hora do lançamento, com export antes.
6. **Ambientes separados (decisão):** a guarda de ambiente (#413) já impede Preview/Dev de usar produção; um projeto de homologação só é necessário se o proprietário quiser testar a API/Auth reais antes de publicar (hoje não há, ver `PARIDADE_LOCAL_SUPABASE.md`).
7. **Homologação da API/Auth reais (E):** PostgREST/GoTrue não rodam neste ambiente (hosts bloqueados); precisa de máquina com Docker ou liberação dos hosts.

## Concluído localmente nesta etapa (L)
Timeouts do `pg_net` (causa, solução e prova local); nivelamento das rotinas do agendador (nova comparação); auditoria de segurança do banco como verificação permanente; endurecimento de 3 funções; build: entrada de 263 KB para 148 KB gz recarregados a cada publicação (vendors separados e cacheáveis; total igual) e correção de uma classe CSS inválida do painel (`[&_label>>select]`, que nunca teve efeito).

## Custos de serviços externos (identificados, sem alteração)
- IA: franquia oficial 100/500/1.700/3.400 mensagens; cache de prefixo pronto e não publicado; falta o teto no provedor.
- Vídeo: minutos por plano com contagem em `video_usage`; custo real depende do provedor (LiveKit) e do teste de 3 dispositivos.
- Notificações e e-mail: consumo ainda não medido; medir no primeiro mês de uso real e reavaliar as franquias.
- Supabase/Vercel: Free hoje; ver item 1.

## Painel de fechamento — 19/12/2026 (sem percentuais; cada linha diz o que foi provado e onde)
Estados: **DC** desenvolvimento concluído · **TL** testes locais aprovados · **VE** validação externa concluída · **PP** promoção preparada · **HP** homologação de produção pendente · **DJ** decisão comercial/jurídica pendente. "—" = não se aplica ainda.

| Item | DC | TL | VE | PP | HP | Evidência / o que falta |
|---|---|---|---|---|---|---|
| Site (código web) na `main` e Vercel | sim | sim | **sim** | — | — | `main` e deploy de produção no mesmo SHA, READY; CI verde |
| Migration 0231 + 0232 | sim | sim (ensaio com reversão idêntica) | não | sim | **pendente** | autorização + export de segurança do proprietário |
| Migration 0233 (saúde do cron) | sim | sim | não | **substituída pela 0241** | **não aplicar** | `PREPARACAO_P2_…` §3.2a: a 0241 redefine `health_cron()`; sem dependência da retenção (proposta separada, adiada) |
| Migration 0234 + 0235 (rotinas) | sim | sim (`verify_0234` 50/50; `verify_idempotencia_rotinas` 52/52; 37 testes) | não | sim | pendente | autorização; sobem juntas e com as 3 funções |
| Migration 0236 (18 índices de FK) | sim | sim (`verify_0236_0237` 30/30; 18 índices revistos um a um; EXPLAIN nos 4 parciais) | não | sim | pendente | autorização; baixa prioridade |
| Migration 0237 (políticas únicas de leitura **+ correção da leitura do membro em `payments`**) | sim | sim (144 cenários: 140 idênticos + 4 da correção; negativos, ex-membro, conta apagada, 8 sessões simultâneas, reversão e reaplicação; auditoria permanente do banco passa) | não | sim | pendente | autorização; cria 1 função (`member_owns_due`) — entra no export de segurança; **limites da prova em `AUDITORIA_DESEMPENHO_E_POLITICAS.md` §3** |
| Funções `account-recovery`, `platform-billing`, `purge-files` (idempotência) | sim | sim | **parcial** | sim | pendente | busca de PaymentIntent validada de verdade no Stripe TESTE (leitura); **cenário de interrupção + chave expirada ainda não executado no Stripe TESTE** (aguarda o secret do proprietário) |
| Funções `assistant-chat` (cache de prefixo), `conecta`, `push-notify`, `support-admin` | sim | sim | não | sim | pendente | autorização; medir custo de IA depois |
| Stripe TESTE: cartão, Pix, reembolso, cobrança automática (aprovada/recusada/3DS) | sim | sim | **sim** (Roadmap ~262–279; linhas 7, 10, 11) | — | — | feito com usuários de teste |
| Stripe TESTE: validador de interrupção/retomada | sim (**integrado na `main`, workflow ativo**) | sim (autoteste 20/20 com Stripe **simulado**; segurança 6/6) | **não — aguarda o secret e a autorização operacional do proprietário** | sim | — | procedimento em `VALIDACAO_STRIPE_TESTE_IDEMPOTENCIA.md` §6; **não será executado sem o secret** |
| Segurança do banco (auditoria permanente + assessor) | sim | sim | **sim** (assessor hospedado, só leitura) | — | — | nada novo; B2 proteção de senha vazada exige plano Pro |
| Desempenho (assessor) | sim | sim | sim (leitura) | sim (0236/0237) | pendente | `AUDITORIA_DESEMPENHO_E_POLITICAS.md`; B1 `payments_read_member` |
| Heartbeat do Supabase | sim | sim | sim | — | — | workflow diário na `main` |
| Limites de IA | sim | sim | não | — | pendente | teto no OpenRouter é ação do proprietário (`LIMITES_CONSUMO_IA.md`) |
| API/Auth reais (PostgREST/GoTrue) | — | não rodam aqui (hosts bloqueados) | não | — | pendente | `PARIDADE_LOCAL_SUPABASE.md`: Docker na máquina do proprietário ou liberar hosts |
| Vídeo (3 dispositivos) | sim | sim | **não** | — | pendente | `ROTEIRO_TESTE_VIDEO.md`; **DJ:** resposta do advogado (`MENSAGEM_ADVOGADO_VIDEO_2.md`) |
| Pagamentos reais | sim (código) | sim | **não** | — | pendente | **DJ/externo:** conta e webhooks de produção, cobrança mínima real, `payments_enabled` |
| Planos pagos (Supabase Pro/Vercel) | — | — | — | — | — | **DJ:** backup diário gerenciado e fim da pausa por inatividade |
| Limpeza dos dados de teste (2 reservas de outubro) | — | — | — | — | pendente | autorização, na hora do lançamento, com export antes |

**Impedimentos reais para o lançamento (todos dependem do proprietário, de serviço externo ou de autorização):** (1) planos pagos; (2) pagamentos reais; (3) teste de vídeo em 3 dispositivos e parecer jurídico; (4) teto de gasto de IA no provedor; (5) autorização das migrations 0231–0237 e das funções, **com export de segurança do proprietário antes**; (6) decisão de retenção do histórico do cron (proposta separada e adiada; não bloqueia a 0233, que foi substituída); (7) executar o validador Stripe TESTE com o secret do proprietário; (8) homologação de API/Auth reais fora deste ambiente.
**Nenhum item acima é trabalho técnico que eu possa concluir sozinho sem alterar o hospedado.**

## Estado de GitHub × Vercel × Supabase — conferido em 23/12/2026 (após a integração das #424 e #425)
| Camada | Estado | Evidência |
|---|---|---|
| GitHub | `main` = `66dba2d` (merge da #425; #424 em `712f3ea`); árvore idêntica à do SHA validado `9339550`, 8 checks verdes; #426 aberta (rascunho, só validação, nunca integrar) | `git`/API de PRs |
| Vercel | produção `dpl_ErPVFvfikgBiEBNTkqUkuKtUTqrE` READY no SHA `66dba2d`; `ileconecta.com.br/version.json` = `66dba2d…`; 4 aliases de domínio no mesmo deployment | `list_deployments`, leitura do `version.json` |
| Supabase principal | **intacto**: 77 migrations (última 0230), 12 funções nas versões de 23–25/11; nada de 0231–0242 aplicado | `list_migrations`, `list_edge_functions` (somente leitura) |
| Sequência | **P0 e P1 concluídos**; próximo: P2. Preparação completa em `PREPARACAO_P2_JANELA_HOMOLOGACAO.md`; pacote operacional do P2 (passos, pré-condições, `edge_base_url`, critérios de backup válido) em `PACOTE_OPERACIONAL_P2.md` | — |
| Dependências | app: 12 achados (2 críticos), **todos de desenvolvimento** (`--omit=dev` = 0); backup: 26 (18 críticos) no SDK da AWS, corrigíveis fixando `@aws-sdk/client-s3` em **`3.1197.0`** (versão exata; testada só em cópia descartável, validação com credenciais reais pendente); **nada alterado** | `PREPARACAO_P2_…` §2 |
| Vercel (inventário) | 188 deployments: 59 produção (1 atual), 129 previews (104 anteriores à #413, um a um no CSV com `proposta_exclusao`); 424 aliases (352 órfãos) | `inventario_deployments.csv` |

(Seção histórica de 19–20/12, mantida para registro; o estado vigente é o acima.)

## Situação de GitHub × Vercel × Supabase principal (conferida em 19–20/12/2026, 22:xx)
Vocabulário: **integrado** = na `main` com CI verde · **deploy** = Vercel READY em produção · **simulado** = teste local ou com fornecedor de mentira · **externo real** = executado contra o serviço de verdade (Stripe TESTE etc.) · **preparado** = versionado, testado e com pacote, não aplicado · **homologado** = executado e conferido em produção.
| Camada | Estado | Evidência |
|---|---|---|
| GitHub | `main` = `d7684bc` (#423); #422 `f64d66e`; #421 `e15ec10`; #420 `f8731d3`. Esta etapa abre nova PR (cadeia 0231–0237, plano único, preparo de API real). Plano: `PLANO_PROMOCAO_UNICO_0231_0237.md`. | histórico da `main` |
| Vercel | produção `dpl_GFhAcQMM…` **READY** no SHA `d7684bc` (`version.json` confirmado); domínios (`ileconecta.com.br`, `www`, `ile-conecta.vercel.app`, alias do time) apontam ao mesmo deploy | `get_deployment` |
| Supabase principal | **intacto**: 77 migrações (a última é a 0230), `house_is_hidden` md5 `b4753f5b…` (definição antiga), 38 rotinas ativas, **nenhuma** função/índice/política das 0231–0237 (`member_owns_due`, `*_fk`, políticas antigas ainda presentes), funções de borda nas mesmas versões (`platform-billing` 40, `account-recovery` 10, `purge-files` 15, `support-admin` 18, `push-notify` 20, `assistant-chat` 64, `conecta` 39) | consultas só de leitura |
| Divergência remanescente | repositório **à frente** do banco em 0231–0237 e à frente das funções em 3 pacotes (`account-recovery`, `platform-billing`, `purge-files`) + `assistant-chat`/`conecta`/`push-notify`/`support-admin` | consequência: nenhuma para o usuário hoje (o código novo é compatível com o schema antigo, provado no pré-flight da #420); o risco é o acúmulo e a janela de promoção, por isso o pacote conjunto e a ordem sugerida acima |
| Ambiente `stripe-teste` e secret | **não verificável por mim** (a API de ambientes/segredos do GitHub é bloqueada neste ambiente, 403); o workflow está **ativo** na `main` e **restrito** a `main` + ambiente `stripe-teste`; sem o secret o script recusa e sai (código 2) | ação do proprietário (`VALIDACAO_STRIPE_TESTE_IDEMPOTENCIA.md` §6) |

## Painel de fechamento — 23/12/2026 (estado real; nada marcado como concluído sem execução)
Mesma legenda acima. "HP pendente" = depende de autorização ou credencial do proprietário. Sequência única: `PLANO_PROMOCAO_UNICO_0231_0237.md` §6.
| Item | DC | TL | VE | PP | HP | Evidência / o que falta |
|---|---|---|---|---|---|---|
| Migrations 0238–0240 (livros imutáveis, estorno externo, MFA/AAL2) | sim | sim (`verify_0238/0239/0240`, rollback 49/49, cadeia 10/10) | não | sim | pendente | P5 |
| Migration 0241 (resultado por execução + isolamento `edge_base_url`) | sim | sim (`verify_0241` 46/46; idempotência 52/52) | não | sim | pendente | P8; exige o segredo `edge_base_url` no cofre (ação autorizada) |
| Migration 0242 (Connect: estorno parcial, comissão, disputa, conciliação) | sim | sim (`verify_0242` 85/85; recusa sem a 0241) | não | sim | pendente | P8 |
| `payments` (v37 hospedada) × banco 0001–0242 | — | **sim** (`verify_payments_antiga_x_banco` 10/10) | não | sim | — | prova de que 0241+0242 antes da publicação não geram 500 |
| `payments` novo × banco 0242 | sim | sim (`verify_edge_x_banco` 38/38, com assinaturas reais) | não | sim | pendente | P8 (publicar depois da 0242) |
| `payments`: vários segredos de webhook (modo, conta e identidade do evento continuam conferidos) | sim | sim (`payments-fn` 6/6; `verify_edge_x_banco` bloco 7c, 7 verificações com HMAC real) | não | sim | pendente | **ação do proprietário:** `STRIPE_WEBHOOK_SECRET` com os segredos dos endpoints ativos separados por vírgula |
| Endpoints Stripe (leitura 23/12) | — | — | **sim (só leitura)** | — | — | só TESTE: 3 endpoints (`payments` ×2 — conta principal e sandbox —, `platform-billing`); nenhum LIVE; nenhum recebe `refund.*`/`charge.dispute.*`; 0 entregas com falha; 0 eventos sem processar no banco |
| Stripe TESTE V1 (cobrança automática) | sim | sim (autoteste 20/20, Stripe simulado) | **não executado** | sim | pendente | só roda na `main` depois do merge da #425; ambiente `stripe-teste` e segredo não verificáveis daqui (API de ambientes do GitHub bloqueada) |
| Stripe TESTE H2 (Connect) | sim | sim (Stripe simulado) | **não executado** | sim | pendente | depois do P8; ampliar eventos dos endpoints (lista em §6.4) |
| Pré/pós-check do P8 e conferência H2 (somente leitura) | sim | sim (`verify_ops_p8` 9/9) | não | sim | pendente | `supabase/ops/p8_precheck.sql`, `p8_poscheck.sql`, `h2_conferencia.sql` |
| Backup — camadas separadas: dados `public`, Auth, metadados do Storage (dump `pg_dump -Fc`) | sim | sim (`verify_backup_horario` 11/11; `backup_restore_local` 20/20) | **não** | sim | pendente | destino externo, chave `age` e segredos; **sem PITR no Free** |
| Backup — **bytes** do Storage (append-only, incremental, manifesto sha256, restauração) | sim | sim (`verify_storage_bytes` 24/24, S3 **emulado**) | **não — NÃO concluído** | sim | pendente | falta ensaio contra o Supabase Storage e o destino reais (credenciais S3 do projeto e do destino); `BACKUP_HORARIO_RPO.md` |
| Isolamento Vercel (variáveis só em production + Vercel Authentication) e contenção dos 181 Previews | sim (`scripts/vercel/isolamento.mjs`) | sim (`tests/vercel-isolamento` 8/8, API simulada; builds reais: preview/dev sem URL nem chave no pacote) | leitura: variáveis ainda em preview/dev e proteção desativada | sim | pendente | `ISOLAMENTO_VERCEL_E_PREVIEWS.md`; só com autorização, passo a passo, testar em 1 preview antigo |
| MFA real (primeiro TOTP) | sim | sim | **não** | sim | pendente | P10 |
