# Matriz única de nivelamento GitHub × Vercel × Supabase (e Stripe TEST) — 25/12/2026

**Esta é a única matriz vigente.** Substitui as tabelas datadas de `NIVELAMENTO_CONTINUO.md` (que continua valendo como método) e de `NIVELAMENTO_2026-12-17.md`. Tudo aqui foi lido em 25/12/2026, só leitura, e repetido depois do merge da #434; nada hospedado foi alterado.

## 1. Estado de referência
| Plataforma | Estado | Evidência |
|---|---|---|
| GitHub | `main` = `5b28bbf101666950093ade851c4342820b847b88` (merge da #434); ramo protegido por regra; única PR antiga aberta: #426 (só CI, nunca integrar) | API |
| Vercel | produção `dpl_R5iQpeWeZtepY3F5HBNFqCdfK5X5` READY no mesmo SHA; `version.json` igual no domínio principal e no `www`; 0 erros de execução em 1 h | API, `version.json` |
| Supabase | 77 migrations registradas, última a 0230; antes e depois do merge: mesmas impressões de 674 funções, colunas, 168 políticas, 134 gatilhos, 32 papéis, permissões, 38 rotinas, cofre e 12 funções de borda | consulta de linha de base repetida |

## 2. Matriz
Situação: **S** sincronizado · **V** só versionado (falta aplicar) · **D** divergente · **H** só hospedado · **?** não verificável por mim.
| # | Objeto | GitHub | Hospedado | Sit. | Risco | Ação | Depende de | Concluído quando |
|---|---|---|---|---|---|---|---|---|
| 1 | Site | `5b28bbf` | Vercel produção `5b28bbf` | **S** | — | — | — | `version.json` = `main` |
| 2 | Esquema até a 0230 | migrations 0001–0230 | **3.069 objetos idênticos, 0 diferentes**, 1 textual aceita (`admin_recovery_get`) | **S** | — | — | — | `comparar.mjs banco` com `MAX_MIGRATION=230` = sincronizado |
| 3 | 0231, 0232 | versionadas | definição antiga | **V** | baixo/médio | P4 | P2, V1 | impressão digital igual |
| 4 | 0238, 0239, 0240 | versionadas | ausentes | **V** | **alto** (livro das casas ainda não tem trava contra alteração no próprio banco; estorno externo não é conciliado; exigência de segundo fator não existe) | P5 | P4 | livros 57/49 com o mesmo checksum |
| 5 | 0234, 0235, **0243** | versionadas | ausentes | **V** | médio (4 de 186 chamadas de rotina estouraram o tempo em cerca de 6 h; tarifas incompletas, §3) | P6 | V1 | rotinas e impressão iguais |
| 6 | 0241, 0242 | versionadas | ausentes | **V** | **alto** (reembolso parcial feito no painel do Stripe é tratado como total) | P8 | P7, `edge_base_url` | `p8_poscheck.sql` todo ok |
| 7 | 0236, 0237 | versionadas | ausentes | **V** | baixo (desempenho) | P11 | ~30 dias de tráfego | assessor sem alerta novo |
| 8 | 0233 | versionada | ausente | — | — | **nunca aplicar** (a 0241 substitui) | — | — |
| 9 | `send-email` | igual | v7 | **S** | — | — | — | — |
| 10 | `payments` | 5 de 7 arquivos à frente | v37 | **V** | **alto** (item 6) | P8, mesma janela | 0242 | fonte = repositório |
| 11 | `platform-billing` | 6 de 7 à frente | v40 | **V** | médio | P7 | V1, 0235, 0243 | idem |
| 12 | `account-recovery` (3/4), `purge-files` (1/1), `support-admin` (2/2), `video` (1/2) | à frente | v10, v15, v18, v16 | **V** | médio-baixo | P7 | P6 | idem |
| 13 | `push-notify` (1/1), `conecta` (2/4), `assistant-chat` (2/4) | à frente | v20, v39, v64 | **V** | baixo | fim do P7 | — | idem |
| 14 | `stripe-check`, `asaas-sandbox-check` | sem fonte | v31, v28, inertes | **H** | baixo | manter (ordem do proprietário) | decisão | — |
| 15 | Rotinas (`pg_cron`) | 39 | 38: 30 iguais, 6 com minuto diferente, 2 com comando diferente, 1 ausente (`payments-reconcile`) | **V** | médio | saem com P6 e P8 | — | `comparar_cron.mjs` sem diferença |
| 16 | Segredo `edge_base_url` | exigido pela 0241 | ausente no cofre | **D** | bloqueia P8 | P2 | autorização | existe com o formato certo |
| 17 | Variáveis da Vercel | `isolamento.mjs` pronto | `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (públicas) ainda em produção, preview e development | **D** | médio (mitigado nas builds novas) | contenção, passo 1 | autorização | só o alvo production |
| 18 | Proteção de deployments | — | login da Vercel e senha **desligados** | **D** | médio | contenção, passo 2 | autorização; revogar o *bypass* do alias antigo | preview antigo pede login |
| 19 | Deployments antigos | `inventario_deployments.csv` (24/12) + 15 novos | 212 = 65 de produção + 147 previews; 104 previews e 46 de produção sem a guarda da #413 | **D** | médio (código antigo público; a RLS continua valendo) | resolvido pelo 18; exclusão só se não alcançar | 18 | idem |
| 20 | Auth: senha vazada | — | desligada | **D** | baixo | ligar | plano Pro | aviso some do assessor |
| 21 | Segundo fator do dono | 0240 | 0 fatores em 9 contas | **D** | médio | P10 | P5, P7, P8 | dono em aal2 |
| 22 | Backup | código integrado; todas as execuções agendadas **puladas** (desligado) | papel `backup_leitura` sem login e sem senha; janela não instalada; nenhum backup existe | **D** | **alto** | P2 | contas, chaves e segredos do proprietário | restauração comprovada |
| 23 | Agendador do GitHub | horário | dispara 6 de ~38 vezes | **D** | médio (RPO de 1 h não garantido) | fechar disparo externo antes da abertura | 22 | 7 dias sem falha |
| 24 | Segredos do GitHub, das funções e do Auth | nomes nos workflows | API recusa a leitura | **?** | — | você confere os nomes no painel | — | lista conferida |
| 25 | Workflows "Temporary…" (2) | arquivo não está na `main`, mas o GitHub os lista ativos | — | **D** | baixo | desativar no painel | proprietário | não aparecem ativos |
| 26 | Webhooks do Stripe TEST | lista de eventos em `PLANO_PROMOCAO_UNICO_0231_0237.md` §6 | 3 endpoints ativos sem `refund.*` e `charge.dispute.*` | **D** | médio | ampliar depois do P8 | P8 | H2 aprovada |

**Conclusão:** não há deriva desconhecida no banco. Aplicando no local só até a 0230, o repositório fica igual ao hospedado; toda diferença vem das migrations pendentes, já versionadas e com reversão.

## 3. Financeiro em Stripe TEST
### 3.1 Duas contas de teste, dois papéis (não trocar as chaves)
| Uso | Conta | Evidência |
|---|---|---|
| Cobrança da plataforma (`platform-billing`) | conta **principal "Ilê Conecta", em modo de teste** | 23 PaymentIntents; nenhuma casa conectada |
| Vendas das casas (`payments`, Connect) e **H2** | **sandbox "Área restrita de Ilê Conecta"** | 5 contas conectadas, 13 comissões |
**Correção (25/12, noite):** o V1 não pode usar **nenhuma** das duas. Ambas têm webhook ativo para funções publicadas, e o teste não seria isolado (na principal, cada pagamento aprovado gravaria 2 linhas de aviso rejeitado em `platform_billing_events`, sem efeito financeiro). O V1 exige uma **sandbox nova, sem nenhum destino de eventos**; o validador lê as duas listas do Stripe até o fim e recusa por padrão (`scripts/stripe/isolamento_conta.mjs`). Em LIVE, o Connect precisa estar habilitado na conta que `payments` usar: é dependência da abertura.

### 3.2 Confronto centavo a centavo (executado; `scripts/stripe/confronto_livro.mjs`)
Real dos dois lados: API do Stripe em TESTE × livros do banco hospedado, só leitura.
| Conferência | Resultado |
|---|---|
| Pagamentos da plataforma | 22 pagos, R$ 2.648,59: **todos** com fatura, uma vez, valor igual |
| Reembolsos da plataforma | 6, R$ 521,64: **todos** registrados com valor igual |
| Tarifas dos pagamentos | R$ 61,34 no Stripe; **R$ 0,71 ausente** no livro (achado A) |
| Tarifas de devolução de Pix | 3 × R$ 0,40 = **R$ 1,20 ausente** no livro (achado B) |
| Comissões das casas | os 9 pagamentos do banco batem (comissão, devolução, bruto = casa + plataforma); 4 comissões do Stripe sem pagamento no banco (achado C) |
| Cobrança automática | 4 tentativas = 4 PaymentIntents (3 aprovadas, 1 recusada); nenhuma duplicada |

### 3.3 Achados
- **A — tarifa perdida em reembolso rápido (corrigido, não publicado).** Fatura paga às 11h23 e reembolsada às 11h28 (UTC, 15/11): a rotina só buscava tarifa de fatura "paga". Correção: 0243 + `platform-billing`.
- **B — custo de devolver Pix fora do livro (corrigido, não publicado).** O Stripe cobra tarifa própria nesse estorno e a plataforma arca. Correção: 0243 lança uma vez por estorno, com a transação de saldo.
- **C — comissões sem pagamento (explicado; nada a corrigir).** Duas de R$ 3,00 em contas de demonstração (`testaccount@example.com`); uma de R$ 17,00, já devolvida, na primeira conta de teste, hoje fora do banco; e uma de R$ 0,04 paga às 20h52 UTC de 28/10, 29 min **antes** de existir o webhook da sandbox. O código atual recusa abrir outra cobrança quando a anterior já foi paga.
- As linhas históricas não foram ajustadas: são dados de teste e saem na limpeza da abertura.

### 3.4 O que falta para "validado em Stripe TEST"
| Item | Estado | Por que não agora | Critério |
|---|---|---|---|
| V1 | **não executado** (autoteste 20/20, Stripe simulado) | exige o segredo; o conector disponível cria cliente, mas não cria pagamento | 20/20 no workflow, a partir da `main` já com a 0243 |
| H2 | **não executado** | exige P8 (0241, 0242, `payments`) e webhooks ampliados | cenários de `HOMOLOGACAO_API_REAL_LOCAL.md` + `h2_conferencia.sql` + confronto sem divergência nova |
Resíduo: 2 clientes de teste sem cartão na sandbox (19/12 e 25/12, marca `idempotencia_0235`), criados ao testar o conector. O validador se recusa a rodar nessa conta, inclusive para limpar: apagar no painel ou deixar, são inofensivos.

## 4. Sequência até o lançamento
Passo a passo do P2 e do P3 pelo celular: `ROTEIRO_P2_P3_CELULAR.md`.
1. **P2:** contas, chaves e segredos do backup → primeiro backup → restauração comprovada; criar `edge_base_url`.
2. **P3 (V1):** sandbox nova sem webhook → cadastrar `STRIPE_TEST_SECRET` → 20/20. Pode andar junto com o P2.
3. **P4 → P5 → P6** (0231, 0232 → 0238, 0239, 0240 → 0234, 0235, 0243).
4. **P7:** cinco funções prioritárias, depois as três restantes.
5. **P8:** 0241 → 0242 → `payments`, na mesma janela.
6. **P9 (H2)** com webhooks ampliados, e **P10** (segundo fator do dono).
7. **Contenção da Vercel** (17, 18, 19): independente; pode ser feita a qualquer momento.
8. **Abertura:** Supabase Pro com PITR, plano comercial da Vercel, Stripe LIVE, Termos e preços, limpeza dos dados de teste, uma cobrança real mínima de Pix e uma de cartão.
9. **P11** (0236, 0237) cerca de 30 dias depois.
