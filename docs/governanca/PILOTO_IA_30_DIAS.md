# Piloto da IA: 30 dias, 5 a 10 casas — 27/12/2026

**Decisão do proprietário (27/12):** US$ 15 **não** é o limite definitivo. O teto e os pacotes saem do consumo medido. A chave do OpenRouter e as configurações dela só mudam com autorização dele.

## 1. Teto temporário do piloto (**aprovado pelo proprietário em 27/12/2026**; a chave é ajustada por ele, o painel depois das janelas A e B)
| Trava | Valor | Por quê |
|---|---|---|
| **Chave no OpenRouter** (externa, reinício mensal) | **US$ 30** | trava final: vale mesmo se o nosso código falhar. No máximo R$ 179 por mês, com dólar a 5,65 e a taxa de 5,5% |
| Teto do mês, no painel | US$ 25 | para **antes** da chave, com aviso ao cliente e à casa; a trava externa só corta |
| Teto do dia | US$ 2,50 | uma falha leva 10 dias para gastar o mês, e o aviso chega no primeiro |
| Por casa, no mês | US$ 5 | franquia inteira do Premium no pior caso (US$ 3,83) mais um pacote de 500 |
| Por casa, no dia | US$ 1 | cerca de 700 respostas: aguenta o dia de venda de um ritual |
| Pessoa em 24 h; pedidos por minuto; Conecta; testes | 60; 60; 20%; 5% | sem mudança |

**Quanto isso cobre, com 10 casas** (custos da `AUDITORIA_CUSTO_IA.md`):
| Cenário | US$ por mês |
|---|---:|
| Uso médio, planos misturados | 1,41 |
| Uso alto, planos misturados | 5,04 |
| As 10 no Premium, todas com a franquia inteira | cerca de 23 |
| As 10 no Premium, franquia inteira e a casa mais pesada possível | cerca de 39: **o teto corta, com aviso** |

US$ 15 cortaria o terceiro cenário e estragaria a medição. US$ 30 cobre com folga. O quarto é improvável e, se vier, é justamente o que os avisos de 50%, 75% e 90% mostram a tempo.

**O teto reinicia no dia 1.** Um piloto que atravessa dois meses pode gastar dois tetos. Começar no dia 1 (ou 2) evita isso.

## 2. Antes da primeira casa
1. Aprovação do teto e limite na chave (proprietário, no painel do OpenRouter).
2. Janelas A e B concluídas. **Sem elas não há medição completa:** a versão publicada hoje não registra Conecta, falhas, descartes nem custo real, e só o limite da chave segura o gasto.
3. Valores da tabela gravados em *Administração > Assistente > Orçamento da IA*, com o motivo "piloto".
4. Uma pergunta real, conferida nos dois lados: custo no painel igual ao da atividade do OpenRouter.

## 3. O que é medido
Tela *Uso da IA por casa* (0254), só para o dono. Sem conversa e sem nome de cliente.
| Corte | O que mostra |
|---|---|
| Casa | custo, respostas, uso da franquia, créditos, botões de pagamento enviados, conversas passadas para a casa, perdas, dia de maior gasto |
| Funcionalidade | assistente (respondeu, vendeu, encaminhou, descartada, falhou), Conecta, testes |
| Modelo | principal e reserva: tokens, cache e custo |
| Período | 7 dias, 30 dias, mês ou datas; planilha com uma linha por casa, funcionalidade e modelo |

As partes somam exatamente o total (`verify_0254`, 39/39).

## 4. Acompanhamento
| Quando | O que olhar | Agir se |
|---|---|---|
| todo dia (aviso automático) | teto do dia, casa no limite | aviso repetido na mesma casa: ver o motivo antes de subir |
| dia 3 | painel x OpenRouter | diferença acima de 5% |
| dia 7 | custo por resposta, cache | acima de US$ 0,0020, ou cache abaixo de 22% (abaixo disso ele encarece) |
| dia 15 | casas usando de verdade | menos de 5: prorrogar o piloto, não decidir com amostra pequena |
| dia 30 | relatório final | — |

**Encerrar antes** se o gasto passar de US$ 20 com menos de 15 dias, ou se a IA passar de 5% da mensalidade de um plano.

## 5. Como o dado vira decisão
Amostra mínima: 20 dias, 5 casas com uso e 300 respostas a clientes. A tela avisa quando ainda não há.
| Decisão | Regra proposta |
|---|---|
| Teto da plataforma | 1,5 vez o ritmo medido em 30 dias, em passos de US$ 5; chave externa 20% acima |
| Limite por casa | o maior entre a franquia inteira no custo dos 5% mais caros e 2 vezes a casa que mais usou |
| Franquia | mexer só se menos de 20% das casas a alcançam (sobra) ou mais de 50% (aperta) |
| Pacotes de 80, 200 e 500 | custo no pior caso até **10%** do preço. Hoje a estimativa é de 7,5% no de 500 |
| Margem do plano | IA até **5%** da mensalidade em uso médio e 10% com a franquia inteira |

Preço, franquia e pacote são decisão do proprietário; o relatório chega com a conta pronta.
