# Matriz única: GitHub × Vercel × Supabase × Stripe — 26/12/2026

**Esta é a única matriz vigente.** Substitui a de 25/12 e as tabelas datadas de `NIVELAMENTO_CONTINUO.md` (que continua valendo como método). Lido em 26/12/2026, só leitura. Itens não relidos trazem a data da prova.
Correções sobre a versão anterior: a `main` **não** estava protegida em 25/12 (a regra existia desativada; ativa desde 25/12 às 23h00); as migrations pendentes são **12**, não 11; os deployments são **107**, não 212 a 215 (a Vercel elimina os antigos).

## 1. Estado de referência
| Plataforma | Estado | Evidência |
|---|---|---|
| GitHub | `main` = `218e689384ca138bd404346a26f2de5cacea8205` (merge da #438); regra ativa: PR obrigatória, sem exclusão, sem reescrita, sem exceções | API |
| Vercel | produção `dpl_jCpEG2PRpE7JqXCVav5R1HJ3WeZQ` READY no mesmo SHA, nos dois domínios | API, `version.json` |
| Supabase | 77 migrations, última a 0230; `promocao_estado.sql` com todas as linhas `ok` | consulta no hospedado |
| Stripe | só TESTE: 3 webhooks; LIVE sem webhook | API |

## 2. Matriz
**A** = eu faço sozinho até a PR. **Aut.** = o que exige você. Risco: alto, médio, baixo.
| # | Item | Estado comprovado | Esperado | Divergência | Risco e impacto | Correção | Depende de | A | Aut. | Aceite |
|---|---|---|---|---|---|---|---|---|---|---|
| **GitHub** | | | | | | | | | | |
| 1 | `main` | protegida; 0 aprovações, nenhum check obrigatório | checks obrigatórios | dá para integrar com check vermelho | médio | exigir os 5 checks estáveis | #438 (feita) | proposta pronta | ligar no painel | API lista os 5 |
| 2 | Publicação de funções | secret do repositório, sem aprovação | Environment com aprovação | caminho antigo aberto | médio: publicar sem você | #439 e `ATIVACAO_SUPABASE_PRODUCAO.md` | merge da #439 | feito | merge, Environment, token | `conferir` verde; secret antigo apagado |
| 3 | Ações de terceiros | por etiqueta em 6 workflows | por SHA | podem mudar sozinhas | médio | #442; os 2 fluxos antigos saem com o item 2 | — | feito | merge | teste da esteira |
| 4 | Varredura de segredos | desligada; repositório público. Histórico inteiro varrido em 26/12: nada | ligada | sem alarme | médio | #442 (no CI) e ligar a do GitHub | — | feito | merge; 2 botões | alerta ativo |
| 5 | Workflows temporários (2) e 40 branches já integradas | ativos no GitHub, fora da `main` | desativados | sobra | baixo | desativar no painel; branches: opcional | — | — | painel | não aparecem |
| 6 | Secrets e Environments | a API recusa a leitura | conferidos por nome | **não verificável por mim** | — | workflow *Conferir segredos do P2* | item 15 | feito | aprovar execução | "Tudo certo" |
| **Vercel** | | | | | | | | | | |
| 7 | Produção | = `main`; TLS e redirecionamento do `www` | idem | — | — | — | — | — | — | `version.json` = `main` |
| 8 | Deployments antigos | 107: 30 de produção e 77 previews; **41 sem a guarda** (7 e 34); nenhum pede login | pedir login | código antigo público contra o banco real (a RLS vale) | médio | Vercel Authentication | — | script pronto | ligar | preview antigo pede login; domínios abrem |
| 9 | Variáveis | 2, públicas, em produção, preview e development | só produção | previews recebem o endereço real | baixo (as builds novas já o apagam) | `isolamento.mjs`, passo 1 | — | script pronto | aplicar | só production |
| **Supabase** | | | | | | | | | | |
| 10 | Esquema até a 0230 | 3.069 objetos iguais (25/12); funções, políticas e gatilhos sem mudança desde então | igual | — | — | — | — | — | — | `comparar.mjs` |
| 11 | P4, P5, P6: 0231, 0232, 0238, 0239, 0240, 0234, 0235, 0243 | ausentes | aplicadas | livro das casas sem trava; estorno externo sem conciliação; segundo fator inexistente; rotinas estouram o tempo | **alto** | #440, janela A | item 15 | ensaio feito | janela A | `promocao_estado.sql` ok em P6 |
| 12 | P8: 0241, 0242 e `payments` | ausentes; v37 | publicados | reembolso parcial feito no painel do Stripe vira total | **alto** | janela C | 11, 13, `edge_base_url` | ensaio feito | janela C | `p8_poscheck.sql` ok |
| 13 | Edge Functions | 1 de 10 igual ao repositório (`send-email`) | 10 de 10 | 9 atrasadas | médio | janela B (P7), uma por vez | 11 | testes feitos | janela B | fonte = repositório |
| 14 | Rotinas | 38 ativas, 0 falhas do agendador em 7 dias; 1 a 4 chamadas em ~187 estouram o tempo a cada 6 h, **sem aviso** | 0 estouros; aviso ao dono | falha invisível | médio | 0234 (prazo de 30 s) e 0241 (alerta no app) | 11, 12 | feito | janelas A e C | 7 dias sem anomalia |
| 15 | Backup | código no ar, testado com B2 emulado; **nenhum backup existe** | cópia real restaurada | sem ponto de retorno | **alto** | #441: conta B2, prova, chaves; depois P2 | conta B2 | feito | conta, chaves, janela, execução | restauração `aprovado: true` |
| 16 | RLS e permissões | 153 tabelas com RLS; visitante não escreve em nenhuma | idem | — | — | — | — | — | — | linha da consulta |
| 17 | Assessor de segurança | 83 informes (tabelas fechadas de propósito); 338 avisos de função privilegiada, todas com caminho fixo e checagem própria (auditadas em 25/12); senha vazada desligada | só a senha vazada pendente | exige plano Pro | baixo | ligar no Pro | item 24 | — | plano | aviso some |
| 18 | Auth | 9 contas, 0 com segundo fator | dono em aal2 | conta do dono só com senha | médio | P10 | 11, 12, 13 | feito | cadastrar | sem o fator, ação sensível recusada |
| 19 | Storage e Realtime | 8 buckets com limite e tipos, 3 privados; 2 tabelas publicadas | idem | — | — | — | — | — | — | igual ao repositório |
| **Stripe** | | | | | | | | | | |
| 20 | Cobrança automática (V1) | **20/20** com Stripe TEST real | idem | — | — | — | — | — | — | execução 51878564317 |
| 21 | Livros × Stripe TEST | valores e reembolsos batem; faltam R$ 0,71 e R$ 1,20 de tarifa, explicados | sem furo novo | corrigido na 0243, não aplicada | médio | janelas A e B | 11, 13 | feito | — | confronto sem furo novo |
| 22 | Webhooks de TESTE | sem `refund.*` nem `charge.dispute.*` | com eles | estorno externo e disputa não chegam | médio | ampliar no P9 | 12 | lista pronta | ampliar | H2 aprovada |
| 23 | Estorno, disputa e comissão (H2) | provado com Stripe **simulado** (127/127) | provado em TEST | falta o real | **alto para abrir** | P9 | 12, 22 | roteiro pronto | executar | toda linha com o esperado |
| 24 | LIVE e planos | sem webhook LIVE; Supabase Free e Vercel Hobby | contas LIVE, Pro com PITR, plano comercial | não pode cobrar | **alto para abrir** | decisões de custo | 23 | — | contratar | cobrança real mínima conciliada |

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

Releitura de 26/12: os mesmos 3 webhooks de teste, nenhum LIVE, nenhuma disputa na conta principal; livros com 57 e 49 linhas idênticas.

### 3.4 O que falta para "validado em Stripe TEST"
| Item | Estado | Por que não agora | Critério |
|---|---|---|---|
| V1 | **executado e aprovado: 20/20** em 25/12/2026 (execução 51878564317, `main` em `30b3d37`), sandbox isolada sem webhook | — | repetir só se o código de cobrança de `platform-billing` mudar antes do P7 |
| H2 | **não executado** | exige P8 (0241, 0242, `payments`) e webhooks ampliados | cenários de `HOMOLOGACAO_API_REAL_LOCAL.md` + `h2_conferencia.sql` + confronto sem divergência nova |
Resíduo: 2 clientes de teste sem cartão na sandbox (19/12 e 25/12, marca `idempotencia_0235`), criados ao testar o conector. O validador se recusa a rodar nessa conta, inclusive para limpar: apagar no painel ou deixar, são inofensivos.

## 4. Caminho crítico
**Conta B2 → prova → backup real → restauração → janela A (P4 a P6) → janela B (P7) → janela C (P8) → H2 e segundo fator → abertura.** O gargalo é o item 15: nada muda no banco antes dele. Itens 1, 2, 4, 5, 8 e 9 são independentes e podem andar já. P11 (0236, 0237) fica para cerca de 30 dias depois. Janelas: `PROMOCAO_DO_BANCO.md`.

## 5. Conclusão por domínio
Contagem de critérios verificáveis atendidos **hoje, no ar**. O que está só em PR ou só testado não conta.
| Domínio | Atendidos | Falta |
|---|---|---|
| GitHub | 3 de 7 (43%): `main` protegida; toda mudança por PR; CI cobre banco, funções, financeiro e restauração | checks obrigatórios; publicação com aprovação; ações fixadas; varredura de segredos |
| Vercel | 3 de 6 (50%): produção = `main`; domínios e TLS; sem erro de execução | previews com login; variáveis isoladas; plano comercial |
| Banco | 3 de 7 (43%): igual ao repositório até a 0230; RLS em tudo; visitante sem escrita | P4; P5; P6; P8 |
| Edge Functions | 1 de 10 (10%) | nove publicações |
| Rotinas | 1 de 4 (25%): agendador sem falha | sem estouro; execução rastreada; aviso ao dono |
| Backup | 2 de 6 (33%): código integrado; restauração provada com dado sintético | prova no B2 real; backup real; restauração real; 7 dias contínuos |
| Financeiro (Stripe) | 3 de 7 (43%): V1; confronto TEST × livro; nenhum evento pendente | P8; H2; conta LIVE; cobrança real mínima |
| Autenticação | 2 de 5 (40%): limite de cadastro por rede; segundo fator implementado e testado | segundo fator no banco; dono cadastrado; exigência ligada |
| Proprietário e jurídico | 0 de 6 confirmados por evidência | Termos e preços finais; retenção (LGPD); operadores na Política; teto de IA; teste de vídeo; limpeza dos dados de teste |
