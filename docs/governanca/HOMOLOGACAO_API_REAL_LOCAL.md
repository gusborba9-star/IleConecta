# Homologação da API real (PostgREST + GoTrue) em máquina com Docker — preparação (20/12/2026)

Por quê: o ambiente deste executor roda PostgreSQL real, mas **não** PostgREST nem GoTrue (hosts bloqueados; `PARIDADE_LOCAL_SUPABASE.md`). Logo, JWT real, papéis `anon`/`authenticated` via API e a RLS vista pelo PostgREST **não** foram homologados. Isto **não** foi simulado como feito.
**Status: preparado; NÃO executado** (precisa de Docker na máquina do proprietário ou liberação dos hosts). Nenhum projeto Supabase novo é criado: tudo é local.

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
Nada abaixo foi executado contra a Stripe: depende de chave TEST autorizada, do endpoint de webhook TEST (Connect) e de uma conta conectada de teste. O código e o banco já foram provados contra um Stripe SIMULADO (`verify_edge_x_banco.mjs`, `tests/payments-conciliacao.test.mjs`); isto é o roteiro para trocar o simulado pelo real.
**Eventos conferidos na documentação oficial da Stripe** (existem e têm estes nomes): `charge.refunded`, `charge.refund.updated`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`. O endpoint **Connect** (eventos das contas conectadas) deve assinar todos; o código só usa o aviso como ponteiro e RELÊ o objeto na API.
| Cenário (conta conectada de teste, cobrança direta) | Esperado no banco |
|---|---|
| Pagamento aprovado, estorno total feito no Dashboard | pagamento `estornado`; bruto/comissão/casa fecham em zero; nenhuma divergência |
| Estorno parcial com `refund_application_fee=true` | 4 lançamentos (estorno bruto/casa e comissão plataforma/casa), cada um com `balance_transaction` `txn_…` |
| Estorno parcial SEM devolver a comissão | divergência `estorno_sem_comissao_devolvida` ou `comissao_nao_devolvida`; nada lançado além do que o saldo da casa comporta |
| Duas parciais, evento repetido e fora de ordem | cada `re_…`/`fre_…` lançado uma vez |
| Disputa (cartão de teste de disputa da Stripe, ver docs.stripe.com/testing) → perdida/ganha | `payment_disputes` acompanha o ciclo; `dispute_withdrawal`/`dispute_reversal` só com `txn_…` real; comissão nunca tocada |
| Evento de outro modo (LIVE) na chave TEST | rejeitado: `modo_incompativel`, nada lançado |
| Rotina diária (`payments-reconcile`) com o webhook desligado | os mesmos lançamentos aparecem sem aviso |
Conferir também: os eventos aparecem em `stripe_events` com o resultado e o `livemode` bate com a chave. Só marcar HOMOLOGADO depois de executar esta tabela com a chave TEST.
