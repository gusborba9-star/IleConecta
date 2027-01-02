# Matriz única: GitHub × Vercel × Supabase × Stripe — 29/12/2026

**Esta é a única matriz vigente.** Substitui a de 25/12 e as tabelas datadas de `NIVELAMENTO_CONTINUO.md` (que continua valendo como método). Lido em 26/12/2026 e relido em 27/12 (banco, rotinas e fonte das funções), só leitura. Itens não relidos trazem a data da prova.
Correções sobre a versão anterior: a `main` **não** estava protegida em 25/12 (a regra existia desativada; ativa desde 25/12 às 23h00); as janelas A (19 migrations e a 0255) e B (8 funções) foram aplicadas em 28/12, e a janela C (0241, 0242, 0256 e `payments`) em 29/12; pendentes, de propósito: 0236 e 0237; os deployments são **107**, não 212 a 215 (a Vercel elimina os antigos).

## 1. Estado de referência
| Plataforma | Estado | Evidência |
|---|---|---|
| GitHub | #444 a #454 integradas em 26 e 27/12; regra ativa: PR obrigatória, sem exclusão, sem reescrita, sem exceções | API |
| Vercel | produção sempre no SHA da `main`, nos dois domínios | API, `version.json` |
| Supabase | 101 migrations: até a 0230, as 20 da janela A (28/12), as 3 da janela C e a 0257 (29/12) | consulta no hospedado |
| Stripe | só TESTE: 3 webhooks; LIVE sem webhook | API |

## 2. Matriz
**A** = eu faço sozinho até a PR. **Aut.** = o que exige você. Risco: alto, médio, baixo.
| # | Item | Estado comprovado | Esperado | Divergência | Risco e impacto | Correção | Depende de | A | Aut. | Aceite |
|---|---|---|---|---|---|---|---|---|---|---|
| **GitHub** | | | | | | | | | | |
| 1 | `main` | protegida; nenhum check obrigatório | checks obrigatórios | dá para integrar com check vermelho | médio | exigir os 5 checks estáveis | #438 (feita) | proposta pronta | ligar no painel | API lista os 5 |
| 2 | Publicação de funções | secret do repositório, sem aprovação; token novo em 28/12, só *Edge Functions*, com validade | Environment com aprovação | caminho antigo aberto | baixo a médio: quem alcançar a `main` publica função; o token já não alcança banco nem segredos | #439 e `ATIVACAO_SUPABASE_PRODUCAO.md` | — (#439 integrada) | feito | Environment, token | `conferir` verde; secret antigo apagado |
| 3 | Ações de terceiros | por etiqueta em 6 workflows | por SHA | podem mudar sozinhas | médio | #442 integrada; os 2 fluxos antigos saem com o item 2 | — | feito | — | teste da esteira |
| 4 | Varredura de segredos | desligada; repositório público. Histórico inteiro varrido em 26/12: nada | ligada | sem alarme | médio | #442 (no CI, integrada) e ligar a do GitHub | — | feito | 2 botões | alerta ativo |
| 5 | Workflows temporários (2) e cerca de 450 branches antigas | ativos no GitHub, fora da `main` | desativados | sobra | baixo | desativar no painel; branches: opcional | — | — | painel | não aparecem |
| 6 | Secrets e Environments | a API recusa a leitura | conferidos por nome | **não verificável por mim** | — | workflow *Conferir segredos do P2* | item 15 | feito | aprovar execução | "Tudo certo" |
| **Vercel** | | | | | | | | | | |
| 7 | Produção | = `main`; TLS e redirecionamento do `www` | idem | — | — | — | — | — | — | `version.json` = `main` |
| 8 | Deployments antigos | 107: 30 de produção e 77 previews; **41 sem a guarda** (7 e 34); nenhum pede login | pedir login | código antigo público contra o banco real (a RLS vale) | médio | Vercel Authentication | — | script pronto | ligar | preview antigo pede login; domínios abrem |
| 9 | Variáveis | 2, públicas, em produção, preview e development | só produção | previews recebem o endereço real | baixo (as builds novas já o apagam) | `isolamento.mjs`, passo 1 | — | script pronto | aplicar | só production |
| **Supabase** | | | | | | | | | | |
| 10 | Esquema até a 0230 | 3.069 objetos iguais (25/12); funções, políticas e gatilhos sem mudança desde então | igual | — | — | — | — | — | — | `comparar.mjs` |
| 11 | P4, P5, P6: 0231, 0232, 0238, 0239, 0240, 0234, 0235, 0243, 0244, 0245, 0246, 0247, 0248, 0249, 0250, 0251, 0252, 0253, 0254, 0255 | **aplicadas em 28/12** | aplicadas | — | — | #440, janela A | item 15 | ensaio feito | janela A | `promocao_estado.sql` ok em P6 |
| 12 | P8: 0241, 0242, 0256 e `payments` | **no ar desde 29/12** | publicados | — | — | janela C | 11, 13, `edge_base_url` | ensaio 68/68 repetido | feito | `p8_poscheck.sql` ok |
| 13 | Edge Functions | **10 de 10 iguais ao repositório** (29/12) | 10 de 10 | — | — | feito | 12 | testes feitos | feito | fonte = repositório |
| 14 | Rotinas | 41 ativas desde 29/12, com resultado por execução; antes, 38, 0 falhas do agendador em 7 dias; na leitura de 26/12 à noite, 186 chamadas em 6 h sem estouro; em leituras anteriores, 1 a 4 estouravam **sem aviso** | 0 estouros; aviso ao dono | falha invisível | médio | 0234 (prazo de 30 s) e 0241 (alerta no app) | 11, 12 | feito | janelas A e C | 7 dias sem anomalia |
| 15 | Backup | **cópia real no B2 e restauração 49 de 49** (28/12) | cópia automática | **no ar desde 29/12**, de 3 em 3 h | baixo | #441: conta B2, prova, chaves; depois P2 | conta B2 | feito | conta, chaves, janela, execução | restauração `aprovado: true` |
| 16 | RLS e permissões | 153 tabelas com RLS; visitante não escreve em nenhuma | idem | — | — | — | — | — | — | linha da consulta |
| 17 | Assessor de segurança | 83 informes (tabelas fechadas de propósito); 338 avisos de função privilegiada, todas com caminho fixo e checagem própria (auditadas em 25/12); senha vazada desligada | só a senha vazada pendente | exige plano Pro | baixo | ligar no Pro | item 24 | — | plano | aviso some |
| 18 | Auth | 9 contas, 0 com segundo fator | dono em aal2 | conta do dono só com senha | médio | P10 | 11, 12, 13 | feito; telas do dono completas em 30/12 (0258) | 1º aplicativo cadastrado em 30/12; segundo aparelho e exigência adiados para depois da operação real (decisão do dono) | sem o fator, ação sensível recusada |
| 19 | Storage e Realtime | 8 buckets com limite e tipos, 3 privados; 2 tabelas publicadas | idem | — | — | — | — | — | — | igual ao repositório |
| **Stripe** | | | | | | | | | | |
| 20 | Cobrança automática (V1) | **20/20** com Stripe TEST real | idem | — | — | — | — | — | — | execução 51878564317 |
| 21 | Livros × Stripe TEST | valores e reembolsos batem; a tarifa de R$ 0,71 foi lançada pela função nova em 28/12; falta R$ 1,20 (tarifa de estorno antiga, fora da janela de 3 dias), explicada | sem furo novo | corrigido na 0243, aplicada em 28/12 | médio | feito | 11, 13 | feito | — | confronto sem furo novo |
| 22 | Webhooks de TESTE | **ampliados em 29/12** (`we_1UVeHi…` e `we_1Ub8jX…`) | com eles | — | — | feito | 12 | eventos recebidos e processados | feito | 0 sem processar |
| 23 | Estorno, disputa e comissão (H2) | **68/68 com Stripe TEST real**, código da `main` (execução 52185154490, `main` em `5b6e2ea`) | provado no ambiente publicado | cancelamento e abertura de disputa aprovados em 29/12; a casa não era avisada da disputa: **corrigido, 0257 no ar** | baixo | P9 | 12, 22 | ROADMAP 202, 203 e 213 | confronto diário de 30/12 conferido: sem divergência nova | toda linha com o esperado |
| 24 | LIVE e planos | sem webhook LIVE; Supabase Free e Vercel Hobby | contas LIVE, Pro com PITR, plano comercial | não pode cobrar | **alto para abrir** | decisões de custo | 23 | — | contratar | cobrança real mínima conciliada |

### 2.1 Correções prontas para as divergências (nenhuma aplicada)
| Item | O que você faria | Por quê |
|---|---|---|
| 1 | Settings → Rules → *main protegida* → exigir os 5 checks | hoje um check vermelho não impede integrar |
| 4 | Settings → Advanced Security → ligar *Secret scanning* e *Push protection* | o GitHub barra a chave antes de publicar |
| 5 | Actions → os dois *temporary-…* → *Disable workflow* | sobra que ninguém usa |
| 8 | Vercel → Deployment Protection → *Vercel Authentication* só nos previews | 41 publicações antigas abertas |
| 9 | Vercel → Environment Variables → deixar as 2 só em *Production* | previews não precisam do banco real |
| cofre | `edge_base_url` ausente | exigido só no P8 |

O que nenhuma cópia traz de volta, e como refazer: `RECONSTRUCAO_DO_AMBIENTE.md`.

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
| H2 | ensaio antecipado **aprovado, 68/68** (27/12 e 29/12); no ambiente publicado, **cancelamento e disputa aprovados** (29/12) | 0257 no ar (29/12); **confronto diário de 30/12 completo e sem divergência nova** | cenários de `HOMOLOGACAO_API_REAL_LOCAL.md` + `h2_conferencia.sql` + confronto sem divergência nova |
Resíduo: 2 clientes de teste sem cartão na sandbox (19/12 e 25/12, marca `idempotencia_0235`), criados ao testar o conector. O validador se recusa a rodar nessa conta, inclusive para limpar: apagar no painel ou deixar, são inofensivos.

## 4. Caminho crítico
**Conta B2 → prova → backup real → restauração → janela A (P4 a P6) → janela B (P7) → janela C (P8) → H2 → última etapa (CNPJ, Pro, LIVE) → abertura.** O segundo fator do dono fica para depois da operação real. Feito até a janela C em 29/12; a prova descartável do B2 foi encerrada em 29/12. Itens 1, 2, 4, 5, 8 e 9 são independentes e podem andar já. P11 (0236, 0237) fica para cerca de 30 dias depois. Janelas: `PROMOCAO_DO_BANCO.md`.

## 5. Situação do produto e da operação
A tabela de percentuais saiu: misturava produto pronto com infraestrutura ainda não contratada. O estado, separado em cinco categorias, com cronograma e critérios de aceite, está em `LANCAMENTO.md`.
