# Homologação da API real (PostgREST + GoTrue) em máquina com Docker — preparação (20/12/2026)

Por quê: o ambiente deste executor roda PostgreSQL real, mas **não** PostgREST nem GoTrue (hosts bloqueados; `PARIDADE_LOCAL_SUPABASE.md`). Logo, JWT real, papéis `anon`/`authenticated` via API e a RLS vista pelo PostgREST **não** foram homologados. Isto **não** foi simulado como feito.
**Status (24/12/2026): EXECUTADO no CI** (workflow `validacao-integrada`, job `pilha`: fumaça 10/10 e mais isolamento entre casas, MFA, Storage, backup e restauração em `scripts/homologacao/pilha_real.mjs`). O procedimento manual abaixo segue válido para rodar numa máquina com Docker. Nenhum projeto Supabase novo é criado: tudo é local.

## Procedimento (na máquina com Docker e a CLI do Supabase)
1. `supabase init` (cria `supabase/config.toml` **só localmente**; não commitar sem decisão) e `supabase start`.
2. `supabase db reset` — aplica `supabase/migrations/*.sql` (0001–0237) sobre um Postgres do Supabase com as extensões reais (`pg_cron`, `pg_net`, `vault`). Qualquer erro aqui é achado novo (o executor simulado ignora a 0068 e usa stubs).
3. `supabase status` e copiar a URL local e a chave **anon** (nunca a de produção).
4. `SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<anon local> node scripts/homologacao/smoke_api_real.mjs`.
5. Esperado: 10/10. A URL só é aceita se for `127.0.0.1`/`localhost` (trava no script, testada).
6. Opcional (depois do Docker): rodar `node supabase/verify/verify_cadeia_0231_0237.mjs` apontando para esse Postgres não é necessário; basta `supabase db reset` limpo.

## O que o fumaça cobre e o que não cobre
Cobre: JWT anon e de usuário reais; `platform_settings` sem a chave `video` para visitante e usuário comum; `payments` vazio para quem não comprou; criação de evento negada a visitante e a usuário sem casa; `member_owns_due` negado a visitante e `false` para mensalidade inexistente (após a 0237).
Não cobre: fluxos com dados (dono de casa, equipe, membro com mensalidade, admin) — exigem fixtures e JWT desses papéis; é a próxima camada, a escrever quando a stack local estiver de pé. Também não cobre Realtime, Storage nem Edge Functions.
**Limite do autoteste:** `--selftest` usa um servidor FALSO só para provar a lógica do script (10/10); **não** prova nada sobre a API real.

## Stripe TEST — cenários do pacote 0238–0242 (preparados; NÃO executados)
**Este é o conjunto H2 (webhooks Connect).** Roda **somente depois** da 0242 e de `payments` publicados (P9), com o endpoint Connect TEST registrado só então. Não é o validador V1 (cobrança automática da plataforma), que roda antes de 0234/0235 — ver `PLANO_PROMOCAO_UNICO_0231_0237.md` §6.2. O H2 foi executado em 29/12/2026 (resultado abaixo).
**Sequência canônica (igual nos 4 documentos):** P0 merge #424 → P1 merge #425 → P1b merge da PR única de fechamento #429 → P2 preparação (export, fontes salvas, segredo `edge_base_url`) → P3 validador Stripe TEST da cobrança automática (V1) → P4 migrations 0231+0232 → P5 migrations 0238+0239+0240 → P6 migrations 0234+0235+0243 → P7 funções `purge-files`, `account-recovery`, `support-admin`, `video`, `platform-billing` → P8 JANELA ÚNICA sem espera de rotina: migration 0241 → migration 0242 → publicar `payments` → P9 homologação Stripe TEST Connect (H2) → P10 segundo fator (MFA) → P11 migrations 0236+0237.
Nada abaixo foi executado contra a Stripe: depende de chave TEST autorizada, do endpoint de webhook TEST (Connect) e de uma conta conectada de teste. O código e o banco já foram provados contra um Stripe SIMULADO (`verify_edge_x_banco.mjs`, `tests/payments-conciliacao.test.mjs`); isto é o roteiro para trocar o simulado pelo real.
**Eventos conferidos na documentação oficial da Stripe** (existem e têm estes nomes): `charge.refunded`, `charge.refund.updated`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`. O endpoint **Connect** (eventos das contas conectadas) deve assinar todos; o código só usa o aviso como ponteiro e RELÊ o objeto na API.
| Cenário (conta conectada de teste, cobrança direta) | Esperado no banco |
|---|---|
| Pagamento aprovado, estorno total feito no Dashboard | pagamento `estornado`; bruto/comissão/casa fecham em zero; nenhuma divergência |
| Estorno parcial com `refund_application_fee=true` | 4 lançamentos (estorno bruto/casa e comissão plataforma/casa), cada um com `balance_transaction` `txn_…` |
| Estorno parcial SEM devolver a comissão | divergência `estorno_sem_comissao_devolvida` ou `comissao_nao_devolvida`; nada lançado além do que o saldo da casa comporta |
| Duas parciais, evento repetido e fora de ordem | cada `re_…`/`fr_…` lançado uma vez |
| Disputa (cartão de teste de disputa da Stripe, ver docs.stripe.com/testing) → perdida/ganha | `payment_disputes` acompanha o ciclo; `dispute_withdrawal`/`dispute_reversal` só com `txn_…` real; comissão nunca tocada |
| Evento de outro modo (LIVE) na chave TEST | rejeitado: `modo_incompativel`, nada lançado |
| Rotina diária (`payments-reconcile`) com o webhook desligado | os mesmos lançamentos aparecem sem aviso |
Conferir também: os eventos aparecem em `stripe_events` com o resultado e o `livemode` bate com a chave. Só marcar HOMOLOGADO depois de executar esta tabela com a chave TEST.

## H2 — preparação completa (23/12/2026); V1 e H2 são homologações distintas
**Resultado de 29/12/2026 (site em `c47b9c2`, `payments` v38, Stripe TEST):** cancelamento de Pix pago e abertura de disputa aprovados no publicado. Reembolso parcial e desfecho da disputa: provados no ensaio 68/68, não repetidos no publicado. Detalhe no ROADMAP 202.
**Pré-requisitos (todos externos):** P8 concluído (`0241 → 0242 → payments` publicada) e estável; chave `sk_test_…` (conta conectada de teste); endpoints ampliados conforme `PLANO_PROMOCAO_UNICO_0231_0237.md` §6 (lista exata de eventos por endpoint); segredo hospedado `STRIPE_WEBHOOK_SECRET` com **os segredos `whsec_…` de cada endpoint ativo separados por vírgula** (até 5).
**O que a lista de segredos NÃO afrouxa** (provado com assinaturas reais HMAC-SHA256 em `verify_edge_x_banco` bloco 7c, 7 verificações): a assinatura só autentica quem enviou; segredo fora da lista → 400; assinatura antiga (>5 min) → 400; segredo válido com evento LIVE na chave TEST → `modo_incompativel`, nada lançado; segredo válido com conta conectada diferente da do pagamento → rejeitado e registrado; o mesmo evento chegando por dois endpoints (dois segredos) → lançado uma vez.
**Passo a passo (cada cenário da tabela acima):** (1) criar a cobrança direta na conta conectada de teste com o app (cartão `4242 4242 4242 4242`); (2) executar a ação no Dashboard TEST (estorno total; estorno parcial com e sem "reembolsar a comissão"; duas parciais) ou `stripe refunds create --charge ch_… --amount … --refund-application-fee=true`; (3) disputa: pagar com o cartão de teste de disputa da Stripe (`4000 0000 0000 0259`) e, para fechar, enviar a evidência com texto `winning_evidence` (ganha) ou `losing_evidence` (perdida) pelo Dashboard/API; (4) evento repetido: *Resend* no Dashboard ou `stripe events resend evt_…`; (5) rotina diária: desligar o endpoint (ou apagar o aviso no teste) e executar `payments-reconcile`; (6) após **cada** cenário rodar `supabase/ops/h2_conferencia.sql` (somente leitura) — todas as linhas devem vir `ok = true`; a linha "divergências abertas" lista só o que o cenário deveria gerar.
**Ao final:** anotar na tabela do `ROADMAP.md` (linha 174) e no `PAINEL_LANCAMENTO.md` os cenários executados, com data e o SHA; só então H2 = HOMOLOGADO. 
