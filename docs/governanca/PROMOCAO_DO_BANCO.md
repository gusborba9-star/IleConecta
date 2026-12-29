# Promoção do banco: como aplicar, conferir e voltar — 26/12/2026

**Estado em 29/12/2026: janelas A (P4 a P6, com a 0255), B (P7) e C (P8, com a 0256) APLICADAS em produção.** Pendente: D. O ensaio abaixo é de 26/12 e fica como histórico.
Ordem e motivos: `PLANO_PROMOCAO_UNICO_0231_0237.md` §6. Lista branca: `PACOTE_OPERACIONAL_P2.md` §2. A 0233 nunca é aplicada.

| Peça | Para quê |
|---|---|
| `node scripts/promocao/preparar.mjs P4 <pasta>` | confere a lista branca e o sha256 de cada arquivo e monta a pasta da etapa: consulta, migrations na ordem, reversões e roteiro. Não conecta em lugar nenhum |
| `supabase/ops/promocao_estado.sql` | uma consulta, só leitura, para todos os pontos de parada. Roda antes e depois de **cada** migration |

**A consulta reprova:** ordem trocada ou buraco; etapa pela metade; 0233 presente; histórico sem registro ou com registro a mais; qualquer linha antiga dos dois livros alterada, apagada ou plantada; trava dos livros desligada; segundo fator ligado antes da hora; rotina a menos ou desligada; anomalia de rotina; `edge_base_url` ausente, duplicado ou de outro projeto; divergência financeira; tabela sem RLS; visitante com permissão de escrita.

## Janelas propostas
| Janela | Conteúdo | Por que junto | Exige antes |
|---|---|---|---|
| A | P4, P5 e P6 (vinte migrations; **aplicada em 28/12**) | nenhuma muda o contrato das funções publicadas; cada uma volta sozinha | backup real restaurado; V1 (feito) |
| B | P7: cinco funções prioritárias e as três restantes, uma por vez (**publicadas em 28/12**) | dependem da janela A; uma rodada de rotinas entre elas | janela A estável por 1 h |
| C | P8: 0241, 0242, 0256 e `payments` (**no ar desde 29/12**) | precisam sair na mesma janela | janela B; `edge_base_url` |
| D | P9 (H2) e P10 (segundo fator) | homologação com o sistema já nivelado | janela C estável |

## O produto entre uma janela e outra (ensaiado em 26/12/2026)
Jornadas no navegador com o **código baixado das funções publicadas hoje** (só leitura) e fornecedores simulados. Ensaio local, não é prova em produção.
| Estado | Resultado |
|---|---|
| hoje: banco 0230 + funções publicadas | as jornadas 06:32, 01:48, 03:27 e 08:26 falham (rodada parcial: 01, 03, 06 e 08) |
| depois da janela A: banco até a 0249 + funções publicadas | as mesmas falhas, **nenhuma nova** |
| depois da janela B: tudo novo, menos `payments` | 60 jornadas passam; 4 são puladas de propósito, todas do defeito (1) |
| depois da janela C: banco até a 0255, sem 0236 e 0237, e todas as funções novas (29/12) | **76 de 76 jornadas** |

**O que falhava no ar em 26/12, resolvido:** (1) **resolvido em 29/12 (janela C):** cancelar um pedido ou uma vaga **já pagos** devolve o dinheiro no Stripe, mas o pedido fica em "reembolso pendente" até `payments` ser publicada (janela C); (2) **resolvido em 28/12:** o cartão automático fica sem ligar se a casa não voltar da página do provedor (`platform-billing`, janela B). Nenhum registro real preso: consultado em 26/12, os 6 reembolsos existentes estão concluídos.
**Regra:** nenhuma cobrança real antes da janela C.
Repetir: `JORNADA_FORA=0236,0237,0241,0242 JORNADA_FUNCOES=<pasta das funções baixadas>`; as jornadas `noAr` são as que o código publicado reprova.

## Defeito encontrado e corrigido no ensaio
A reversão da 0241 devolvia a função de saúde da **0233**, que é proibida e nunca esteve no hospedado. Uma reversão de emergência do P8 a instalaria em produção. Agora devolve a da 0157, a que está lá hoje; `verify_promocao.mjs` impede a volta do erro.

**Provas:** `supabase/verify/verify_promocao.mjs` (as dez migrations uma a uma, 18 situações proibidas e a volta completa) e `tests/promocao-preparar.test.mjs`.
