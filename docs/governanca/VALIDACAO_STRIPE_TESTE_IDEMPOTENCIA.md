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

## 3. Como rodar (ação do proprietário; nunca me enviar a chave)
- Pelo GitHub: criar o secret `STRIPE_TEST_SECRET` (chave **de teste**) e disparar o workflow manual "Stripe TESTE - idempotencia da cobranca automatica". Ou
- Localmente: `STRIPE_TEST_SECRET=sk_test_… node scripts/stripe/validar_cobranca_automatica_teste.mjs`.
- Sem rede nem chave: `--selftest` (13/13 hoje; usa um Stripe simulado só para provar a lógica do script).

## 4. Dependências e riscos
- Depende de uma chave de teste (secret do repositório ou máquina do proprietário). Sem ela, o item fica **pendente do proprietário**, não de código.
- A busca do Stripe é eventualmente consistente (até ~1 min). O script espera até ~90 s; na produção a retomada ocorre ~24 h depois, sem esse risco. Se a busca ainda não tiver indexado, a retomada pode tentar cobrar de novo: mitigado pela chave de idempotência (vale 24 h) e pela guarda da tentativa "iniciada"; coberto por teste local.
- Clientes e PaymentIntents de teste ficam na conta de teste (sem custo, sem dinheiro real).
- O resultado não substitui o teste com cobrança real mínima antes de ativar `payments_enabled` (pendência de lançamento separada).
