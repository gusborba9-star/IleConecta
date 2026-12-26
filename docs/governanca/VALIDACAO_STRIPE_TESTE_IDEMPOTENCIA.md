# Validação isolada da cobrança automática no Stripe (modo TESTE) — 19/12/2026

Ordem do proprietário: não publicar `platform-billing`; validar antes, em ambiente isolado, o ciclo cobrança → interrupção → retomada com chave de idempotência expirada → busca do PaymentIntent → sem duplicidade → baixa da fatura.

## 1. O que já estava validado com usuários de teste (não refeito)
- Cartão aprovado, recusado e com autenticação (3DS), reembolso, Pix e retomada de checkout: Roadmap linhas ~262–279 (10/11/2026) e linhas 7, 10 e 11 (cobrança automática no cartão salvo).
- Evidência real adicional (19/12/2026, API do Stripe em TESTE, só leitura): a busca `metadata['charge_id']:'…' AND metadata['attempt']:'1'` usada pelo adaptador devolveu exatamente 1 PaymentIntent para uma fatura real de teste (`pi_3UbU1p…`, recusado). Há PaymentIntents `succeeded` e 3DS de cobranças automáticas anteriores na conta de teste.

## 2. O que faltava
Queda **depois** de cobrar, retomada com chave nova (equivale a mais de 24 h depois) e prova de que o Stripe continua com **um** PaymentIntent. A ferramenta do Stripe disponível a mim é somente leitura para PaymentIntents (não cria nem anexa cartão), e a função hospedada não pode ser publicada nem alterada. Alternativa isolada:

`scripts/stripe/validar_cobranca_automatica_teste.mjs` roda o **código real** (`autoCharge` + `createStripeAdapter`) contra a **API real do Stripe em TESTE**, com a fatura simulada em memória. Nada toca no Supabase, na produção ou na função hospedada.

Cenários: A) aprovado, repetir não cobra de novo; B) cobra, cai antes da baixa, duas retomadas com chave de idempotência nova a cada chamada → 1 PaymentIntent, fatura baixada uma vez; C) recusado; D) exige autenticação (cancelado → `exige_acao`); E) busca sem resultado → nada a retomar.

Salvaguardas: recusa chave que não seja `sk_test_…`; aborta se o Stripe responder `livemode=true`; nunca imprime o segredo; clientes criados levam `metadata.teste=idempotencia_0235` (limpeza trivial no painel de teste).

## 2.1 Estado (19/12/2026, 22h)
Validador e workflow **integrados na `main`** (#422, `f64d66e`); workflow ativo, só `workflow_dispatch`, `if: github.ref == 'refs/heads/main'`, `environment: stripe-teste`, `permissions: {}`. **Execução real: não realizada** — depende do secret `STRIPE_TEST_SECRET` e da autorização operacional do proprietário. Não será executada sem secret e a chave nunca é pedida por chat. Nenhuma função hospedada foi publicada para viabilizar o teste.

## 3. O que é REAL e o que é SIMULADO
| Elemento | Real (Stripe TESTE) | Simulado (memória) |
|---|---|---|
| Código de cobrança (`autoCharge`) e adaptador do Stripe | **código de produção, sem alteração** | — |
| Clientes, cartões de teste (`pm_card_visa`, `pm_card_chargeCustomerFail`, `pm_card_authenticationRequired`) | real | — |
| PaymentIntents, recusa, 3DS, cancelamento, chaves de idempotência, busca por metadata | real | — |
| Fatura, tentativas, baixa (banco) | — | simulados (o Supabase não é tocado); a lógica de tentativa "iniciada" é a mesma do banco e foi provada em PG real em `verify_idempotencia_rotinas` |
| "Queda depois do Stripe aceitar" | — | exceção injetada **depois** da resposta real do Stripe |
| "Chave de idempotência expirada" | — | cada chamada recebe chave nova (equivale a >24 h); o Stripe nunca vê a mesma chave duas vezes |
| Falha transitória na baixa | — | exceção injetada na confirmação |
| Execuções simultâneas | duas chamadas reais em paralelo ao Stripe | a fatura em memória (a trava real do banco é provada em PG real) |

## 4. Cenários (cada um com asserções objetivas)
A) aprovado; repetir não cobra. B) **queda após o aceite + chave expirada**: a retomada localiza o PaymentIntent pela busca, baixa uma vez e o Stripe termina com **1** PaymentIntent. C) recusado. D) exige autenticação. E) falha transitória na baixa: baixa adiada, recuperada na rodada seguinte, sem nova cobrança. F) duas execuções simultâneas: 1 PaymentIntent e 1 baixa. G) busca de fatura nunca cobrada: nada a retomar.

## 5. Travas de segurança (provadas em `tests/stripe-validador-seguranca.test.mjs`)
Gatilho só manual (`workflow_dispatch`), sem `pull_request`/`push`/`schedule`; `permissions: {}`; só roda na `main` (um ramo alterado não recebe o segredo); ambiente `stripe-teste`; o segredo aparece em **um** passo, mascarado com `::add-mask::` e pelo próprio script; recusa qualquer chave fora de `sk_test_` (inclui `sk_live_`, `rk_*`, `pk_*`); confirma `livemode=false` na conta **antes de qualquer escrita** e aborta se qualquer resposta trouxer `livemode=true`; só fala com `api.stripe.com`; todo objeto criado leva `metadata.teste=idempotencia_0235` e `metadata.run`; a limpeza apaga somente clientes **desta execução** (ou, no modo "limpar", os que têm a marca) e reconfere a marca no objeto antes de apagar; PaymentIntents de teste não são apagáveis e ficam como evidência.

## 5.1 Isolamento da conta (25/12/2026)
**Recusa por padrão.** Antes de qualquer escrita, em todas as ações, e de novo antes de cada cenário e da limpeza, o validador lê `/v1/webhook_endpoints` e `/v2/core/event_destinations` (inclui Amazon EventBridge e Azure) até a última página. Qualquer destino que não esteja `disabled` nas listas em que aparece aborta (código 4), seja qual for o evento: conhecido, curinga, futuro ou ausente. Lista incompleta, repetida, malformada, sem permissão ou com página apontando para outro endereço também aborta. `conferir` é só leitura por trava no ponto único de saída de rede. **Limite:** um webhook ligado durante um cenário só é percebido no início do seguinte; e o validador não enxerga avisos configurados por outra plataforma a que a conta esteja conectada, por isso a sandbox precisa ser nova.

## 5.2 Primeira conferência real (25/12/2026, execução 51862087167): INCONCLUSIVA
Sandbox `V1 isolada`, ambiente `stripe-teste` com aprovação e só `main`. `livemode=false` confirmado; lista v1 lida até o fim; lista v2 recusada pelo Stripe com 415, porque o validador declarava corpo de formulário numa leitura. Abortou (código 4) só com três leituras; nada criado. Correção: `Content-Type` só quando há corpo. O teste simulado não reproduzia essa recusa; agora reproduz.

**Segunda conferência (execução 51864514713, `main` `2eb7818`): APROVADA.** `livemode=false`, duas listas lidas até o fim, nenhum destino ativo, nada criado.

## 5.3 Parada imediata e prestação de contas (25/12/2026)
Termos do proprietário para a execução real, que o código anterior não cumpria (seguia após um FAIL e não listava os objetos): no **primeiro** FAIL ou erro de API nada mais é criado e nenhum cenário seguinte roda; só os clientes desta execução são apagados, com exclusão confirmada pelo Stripe. Se o isolamento for perdido, nem isso: os clientes ficam e são listados. Só são tolerados os erros que fazem parte dos cenários: cartão recusado ou com autenticação (402) e chave de idempotência em uso nas chamadas simultâneas (409). Todo término imprime os IDs de clientes criados, excluídos e remanescentes e dos PaymentIntents. Aprovado só com exatamente 20/20 e limpeza completa. Linhas do autoteste saem marcadas com `[AUTOTESTE]`.

## 5.4 Revisão adversária antes da execução real (25/12/2026)
Três defeitos do próprio teste, corrigidos antes de gastar a execução:
1. **Cenários B e E não provavam a retomada.** A chave "expirada" recomeçava a contagem a cada rodada e saía igual; o Stripe devolveria a cobrança antiga mesmo com a retomada quebrada. Agora nunca se repete. As validações anteriores destes dois cenários (autoteste 20/20) não provavam esse ponto no V1.
2. **Contagem pela busca.** A busca do Stripe pode levar cerca de 1 min para mostrar um pagamento novo: reprovaria F à toa e poderia não enxergar uma duplicata. A unicidade passou a ser provada pela lista de pagamentos do cliente de cada cenário, que é imediata.
3. **Simulador otimista.** Agora atrasa a busca e usa os estados reais do Stripe.

`tests/stripe-validador-sabotagem.test.mjs` quebra a cobrança de 7 formas numa cópia e exige que o V1 reprove cada uma.

## 6. Procedimento exato para o proprietário (nunca me envie a chave)
1. No Stripe, crie uma **sandbox nova só para este teste, sem nenhum webhook**, e copie a chave secreta de teste `sk_test_…` dela (Desenvolvedores → Chaves de API). As duas contas de teste atuais têm webhook ativo para funções de produção e são recusadas pelo validador. Chaves restritas (`rk_…`) não são aceitas pelo script.
2. No GitHub: repositório → Settings → Environments → **New environment** → nome `stripe-teste` (opcional: marcar "Required reviewers" com você mesmo e restringir a branch `main`).
3. Dentro do ambiente `stripe-teste` → **Add environment secret** → nome `STRIPE_TEST_SECRET`, valor = a chave `sk_test_…`.
4. Actions → "Stripe TESTE - idempotencia da cobranca automatica" → **Run workflow** → branch `main` → ação `conferir` (só leitura) e depois `validar`.
5. Resultado esperado: 7 blocos A–G, todos PASS ("20 verificações"; aprox. 3–6 min por causa da espera da busca do Stripe) e a linha "Conta Stripe em modo TESTE confirmada". Se algum FAIL aparecer, me avise: o log não contém o segredo.
6. Limpeza opcional: rodar o mesmo workflow com ação `limpar`.
Alternativa local: `STRIPE_TEST_SECRET=sk_test_… node scripts/stripe/validar_cobranca_automatica_teste.mjs`.

## 7. Dependências e riscos
- Depende da chave de teste (ação do proprietário). Sem ela o item fica **pendente do proprietário**, não de código.
- A busca do Stripe é eventualmente consistente (até ~1 min): o script espera até ~90 s antes de afirmar; na produção a retomada ocorre ~24 h depois (sem esse risco). Se a busca ainda não indexar, a chave de idempotência (24 h) e a guarda da tentativa "iniciada" impedem cobrança dupla; coberto por teste local.
- Cenário F com o Stripe real pode devolver "chave em uso" (409) a uma das duas chamadas simultâneas: o código trata como resposta desconhecida e a rodada de fechamento conclui; o que se afirma é **1 PaymentIntent e 1 baixa**.
- Efeito colateral limitado à conta de teste: sem dinheiro real, sem custo.
- Este teste **não substitui** a cobrança real mínima antes de ativar `payments_enabled`.

## 8. Quando executar (definido em 23/12/2026) — V1, não confundir com a homologação Connect (H2)
- Este validador (**V1**) prova a cobrança automática da PLATAFORMA (cartão salvo da casa, `platform-billing`). Ele importa `platform-billing/core.js`, `stripeAdapter.js`, `provider.js` e `logic.js`, que **a #425 alterou**; como o workflow só roda a partir da `main`, **V1 só vale depois do merge da #425** (antes disso testaria o código antigo) e deve ficar **verde antes de aplicar 0234/0235 e de publicar `platform-billing`**.
- A homologação dos webhooks Connect (estorno, comissão, contestação, conciliação) é **H2**, outro conjunto, **somente depois da 0242 e de `payments` publicada** (`HOMOLOGACAO_API_REAL_LOCAL.md`).
- Estado: **V1 não executado**. Autoteste local (sem rede) do código integrado: 20/20.
- **Sequência canônica (igual nos 4 documentos):** P0 merge #424 → P1 merge #425 → P1b merge da PR única de fechamento #429 → P2 preparação (export, fontes salvas, segredo `edge_base_url`) → P3 validador Stripe TEST da cobrança automática (V1) → P4 migrations 0231+0232 → P5 migrations 0238+0239+0240 → P6 migrations 0234+0235+0243 → P7 funções `purge-files`, `account-recovery`, `support-admin`, `video`, `platform-billing` → P8 JANELA ÚNICA sem espera de rotina: migration 0241 → migration 0242 → publicar `payments` → P9 homologação Stripe TEST Connect (H2) → P10 segundo fator (MFA) → P11 migrations 0236+0237.
