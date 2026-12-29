# Roteiro operacional: backup, nivelamento e financeiro — 27/12/2026

Junta os objetivos 3, 4 e 5 numa sequência só, do estado de hoje até o financeiro homologado. **Nada daqui foi executado no hospedado.** Cada linha com 🔒 pede uma autorização própria; autorizar uma não autoriza a seguinte.

**Hoje (29/12):** `main` publicada; janelas A, B e C em produção; esperando, de propósito: 0236 e 0237 (depois da abertura). Prova do B2 encerrada; backup real feito e restaurado, ainda sem cópia automática.
**Dependência única que trava tudo:** backup real com restauração comprovada (3.2 a 3.4).

## Mapa
| Passo | O que é | Precisa de | Quem | Tempo | Volta atrás? |
|---|---|---|---|---|---|
| 3.1 | prova descartável do B2 | conta B2, bucket e chave restrita | você no painel do B2; o resto Claude dispara no GitHub | 15 min, +24 h | sim: chave vence sozinha; o bucket fica, para provas futuras |
| 3.2 🔒 | buckets, chaves e segredos definitivos | 3.1 concluída; texto M1 aprovado | você, pelo celular, em três etapas curtas | 40 min | o bucket sim; **a trava não** |
| 3.3 🔒 | primeira cópia real | 3.2 | você aprova, Claude confere | 30 min | nada muda no banco |
| 3.4 🔒 | restauração comprovada | 3.3 | você aprova, Claude confere | 60 min | ambiente some no fim |
| 4.1 🔒 | janela A: 19 migrations (0236 e 0237 ficam para depois) | **3.4 aprovada** e cópia nova | Claude | 1 a 2 h | sim, uma a uma |
| 4.2 🔒 | janela B: 8 funções | 4.1 estável por 1 h | Claude, você aprova no GitHub | 2 a 3 h | sim: republica a anterior |
| 4.3 🔒 | janela C: 0241, 0242 e `payments` | 4.2 estável; `edge_base_url` | Claude, você aprova | 1 h | sim, ordem inversa |
| 5.1 🔒 | ensaio antecipado no Stripe TEST | nada: roda no GitHub | você dispara e aprova, Claude confere | 15 min | não toca no hospedado |
| 5.2 🔒 | H2: venda, reembolso e disputa | 4.3 | você e Claude | 2 h | dados de teste |
| 5.3 🔒 | uma cobrança real, devolvida | 5.2, conta LIVE, planos Pro | você | 15 min | devolvida |

## Objetivo 3 — backup e recuperação
Detalhe: `BACKUP_B2.md`, `ROTEIRO_P2_P3_CELULAR.md`, `RECONSTRUCAO_DO_AMBIENTE.md`.

**3.1 Prova descartável: CONCLUÍDA em 29/12** (`confirmar` não se aplica: o bucket fica). Workflow `prova-b2.yml`, sem terminal e sem chave mestra. Verificar: etapas `iniciar`, `acompanhar`, `encerrar` e `confirmar` verdes. Parar se: pedir cartão; qualquer FAIL. Esperado: trava, leitura, bloqueio e recuperação provados no B2 real.

**3.2 Definitivo.** Bucket, duas chaves e 10 segredos, tudo no painel (`BACKUP_B2.md`, Parte 2). O bucket e as regras não dependem do texto M1; a primeira cópia real depende. Antes da cópia: chave de cifra mestra guardada no gerenciador **e** em papel. Verificar: *Conferir segredos do P2* verde nos dois ambientes. Risco: chave mestra perdida torna as cópias ilegíveis; trava de 30 dias não se desfaz. Parar se: um segredo não conferir.

**3.3 Primeira cópia.** Sequência: linha de base (só leitura) → janela de leitura de 30 min → cópia → a janela fecha sozinha. Verificar: execução verde, linha de base idêntica, papel de leitura sem acesso. Reversão: nenhuma necessária; `papel_backup_suspender.sql` se houver suspeita.

**3.4 Restauração.** Banco descartável no GitHub, sem ligação com a produção. Verificar: `aprovado: true`, tabela a tabela e arquivo a arquivo, CPF/CNPJ decifrando, tempo medido. **Só aqui o objetivo 3 passa a "comprovado".** Parar se: qualquer item FAIL; nenhuma migration é aplicada.

**Depois:** cópia de hora em hora com vigia externa (autorização própria), até a véspera da abertura.

## Objetivo 4 — nivelamento
Detalhe: `PROMOCAO_DO_BANCO.md`, `PLANO_PROMOCAO_UNICO_0231_0237.md` §6.3. **Regra das três janelas:** cópia nova antes; `promocao_estado.sql` antes e depois de cada passo; a primeira linha que não for `ok` para tudo.

**4.1 Janela A.** 0231, 0232 → 0238, 0239, 0240 → 0234, 0235, 0243 a 0255. **Aplicada em 28/12/2026**, com a 0255 (correção achada na conferência). **A 0233 nunca.** Efeito para quem usa: denúncia de publicação, tarefas, salvos, meus dados completos e extrato passam a funcionar; listas mais rápidas; lembretes de compromisso; aviso a quem comprou quando a casa muda a data. Risco: baixo; cada uma foi ensaiada com o código publicado hoje e nenhuma falha nova apareceu. Verificar: livros financeiros idênticos, 40 rotinas ativas, 1 h sem anomalia. Reversão: da última para a primeira; perde só o que foi criado nas tabelas novas.

**4.2 Janela B.** **Publicada em 28/12/2026.** IA real conferida em 29/12. `purge-files` → `account-recovery` → `support-admin` → `video` → `platform-billing` → `push-notify` → `conecta` → `assistant-chat`. Uma por vez, com uma rodada de rotinas entre elas. Efeito: corrige o cartão automático e liga o orçamento da IA. Verificar: função igual ao repositório; chamada sem credencial recusada; na `assistant-chat`, uma pergunta real aparece em *Orçamento da IA* com custo e nenhuma linha "sem custo informado". Reversão: republicar a fonte guardada.

**4.3 Janela C.** **Feita em 29/12/2026**, com a 0256. Criar `edge_base_url` → `p8_precheck.sql` → 0241 → 0242 → publicar `payments` → `p8_poscheck.sql` na hora e 30 min depois. Efeito: corrige o reembolso que ficava pendente; disputas e estornos parciais passam a ser lançados. Reversão: `payments` anterior, 0242, 0241. **Nenhuma cobrança real antes daqui.**

**Correções de configuração, a qualquer momento (sua mão):** `MATRIZ_NIVELAMENTO.md` §2.1.

## Objetivo 5 — financeiro
**Já provado no Stripe TEST real:** cobrança automática do plano, 20 de 20; venda, comissão, reembolso, disputa e conciliação com cartão, 68 de 68 (27/12). **Ainda não provado com o Stripe real:** Pix nas vendas, entrega do aviso pelo próprio Stripe ao nosso endereço, repasse à conta bancária e a função publicada.

**5.1 Ensaio antecipado: APROVADO em 27/12, 68 de 68 (execução 52185154490, `main` em `5b6e2ea`).** O saldo da conta da casa bateu com o livro, centavo a centavo. Repetir só se `payments` mudar antes da janela C. **Mudou em 28/12** (segundo fator, #467): repetido em 29/12, **68 de 68** (execução 52565660695). Workflow *Stripe TESTE - ensaio financeiro*, só manual e só da `main`. O código novo de `payments` e o banco completo rodam dentro do GitHub, contra a sandbox `V1 isolada`. São 68 conferências: venda, clique duplo, recusa, aviso repetido e perdido (inclusive com quem pagou e não voltou ao app), última vaga, cancelamento com queda de rede, reembolso aprovado, estornos parciais, disputa ganha e perdida, conciliação sem aviso e, no fim, o livro contra o saldo da conta, centavo a centavo. **Primeiro `conferir`** (só leitura, travada: a primeira escrita encerra tudo; prova que a conta é a `V1 isolada`, a chave de teste, o isolamento e o Connect); **depois `ensaiar`**. Parar se: qualquer FAIL (o ensaio para sozinho). Fica na sandbox: 1 conta e cerca de 12 cobranças de teste. Continua simulado: a entrega do aviso e a conclusão do cadastro da casa. **No simulador já achou um defeito nosso**, corrigido na 0252. Serve para achar defeito **antes** da janela C, sem esperar o B2. Não substitui a H2, que prova os avisos chegando ao sistema publicado.

**5.2 H2.** **Executado em 29/12/2026** (cancelamento de Pix e compra contestada; ROADMAP 202). Achado: contestação sem aviso, corrigida na 0257 (**no ar em 29/12**). Antes: ampliar os eventos dos dois endpoints TEST (lista no plano único §6.4) e pôr os segredos de assinatura.
| Cenário | Esperado |
|---|---|
| venda de serviço e de ritual | pedido confirmado; comissão de 4% e 15%; tarifa com a casa |
| duas pessoas na última vaga | uma confirma; a outra é devolvida |
| clique duplo e aviso repetido | uma cobrança, um lançamento |
| cancelamento do pedido pago | devolve tudo e fecha como reembolsado |
| estorno total, parcial e dois parciais | livro igual ao Stripe, comissão proporcional |
| disputa aberta, ganha e perdida | lançada; sem valor inventado |
| aviso perdido | a conciliação diária recupera |
| plano: assinar, renovar, recusar cartão, cancelar | fatura única, avisos e bloqueio na ordem |

Verificar: `confronto_livro.mjs` sem divergência. Parar se: lançamento duplicado, sem transação do Stripe ou de outro modo. Reversão: desligar `payments-reconcile` e não abrir vendas.

**5.3 Cobrança real mínima**, devolvida e conciliada, na transição para os planos Pro (`LANCAMENTO.md` §5).

## Custo
Prova, cópia, janelas, ensaio e H2: zero esperado. Supabase Pro e Vercel Pro (US$ 45) só na transição.

## Concluído quando
| Objetivo | Evidência única que vale |
|---|---|
| 3 | restauração de cópia real com `aprovado: true` |
| 4 | `promocao_estado.sql` e `p8_poscheck.sql` todos `ok`; 10 funções iguais ao repositório |
| 5 | H2 com todas as linhas no esperado e a cobrança real conciliada |
