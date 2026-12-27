# Auditoria do custo da IA — 27/12/2026

**Resposta curta:** a IA custa de 0,1% a 2,2% da receita. O teto de US$ 15 é o ponto de partida; **o do piloto e o definitivo seguem `PILOTO_IA_30_DIAS.md`**; os limites do dia, da casa e da pessoa foram ajustados. **O que é medido:** preços, prompts e 40 respostas reais de teste. **O que é hipótese:** quantas pessoas vão conversar, porque ainda não há cliente real.
Refazer as contas: `node scripts/ia/projecao.mjs`.

## 1. Modelos e preços
| Rota | Principal | Reserva | Onde se define |
|---|---|---|---|
| Assistente das casas (`assistant-chat`) | `anthropic/claude-haiku-5.5` | `openai/gpt-6-luna` | código; as 4 casas usam o padrão |
| Conecta, suporte (`conecta`) | o mesmo | a mesma | código, **ou** o segredo `CONECTA_MODELS`, cujo valor não consigo ler |
| Teste do painel | o que o dono escolher: os dois acima ou `openai/gpt-4o-mini` | — | tela |

**Só essas três rotas chamam IA.** Página da casa, pedidos, moderação, indicadores, avisos, vídeo e rotinas agendadas não usam. As versões publicadas têm os mesmos modelos do repositório.
Preço no OpenRouter em 26/12: os dois modelos a **US$ 0,10 e US$ 0,50** por milhão; cache a 0,01 (ler) e 0,125 (gravar). O `gpt-4o-mini`: 0,15 e 0,60. **Antes não havia preço nenhum no código:** a #453 dependia só do custo informado pelo provedor. Agora há tabela, usada quando ele não informa.
Taxa de 5,5% na compra de créditos: incluída nos valores em reais. IOF e variação do dólar: não.

## 2. Consumo real (banco publicado, só leitura)
| | Respostas | Entrada média | p95 | Saída média | Custo médio |
|---|---:|---:|---:|---:|---:|
| Haiku 5.5, novembro | 40 | 6.737 | 7.662 | 161 | US$ 0,00075 |
| GPT-4o mini, outubro (modelo antigo) | 14 | 1.242 | 1.712 | 38 | US$ 0,00021 |

Tudo é teste: 2 casas, 3 pessoas. As 40 somam **US$ 0,03**. Produção com cliente real: zero. Conecta: nenhum registro, e a versão publicada não grava tokens. Dezembro: nenhuma resposta. Uma das 40 foi refeita (13.626 tokens): 2,5%.

## 3. Custo por rota
Fórmula: `(entrada x 0,10 + saída x 0,50) / 1.000.000`. Entrada = letras do prompt que o código monta / 2,3, mais 1.000 de histórico.
| Rota | Tokens de entrada | Saída | US$ por chamada |
|---|---:|---:|---:|
| Assistente, Essencial | 7.019 | 161 | 0,00078 |
| Assistente, Profissional | 10.223 | 161 | 0,00110 |
| Assistente, Premium | 12.353 | 161 | 0,00132 |
| Conecta | 27.729 | 250 | 0,00290 |
| Teste do painel (13 chamadas) | 5.921 | 161 | 0,00874 por rodada |

- **A Conecta custa quase 4 vezes a assistente:** manda a base de conhecimento inteira (62 mil letras) em cada pergunta. Não estava em nenhuma conta minha. No volume esperado é pouco (US$ 6 com 200 casas em uso alto).
- **Cache:** a assistente nova e a Conecta marcam a parte fixa. Com 60% de acerto, a resposta cai cerca de 25%; abaixo de 22% de acerto, fica até 16% mais cara. **Não contei com essa economia**: só se mede depois de publicar.

## 4. Projeção por mês
| Hipótese | Baixo | Médio | Alto |
|---|---|---|---|
| Pessoas que conversam com a casa (Essencial / Profissional / Premium) | 4 / 8 / 15 | 10 / 25 / 50 | 20 / 60 / 150 |
| Conversas por pessoa x respostas por conversa | 1 x 5 | 1,5 x 6 | 2 x 8 |
| Parte respondida pela assistente (casa ausente) | 50% | 70% | 90% |
| Descartadas e tempo esgotado | 1% | 3% | 5% |
| Contas que usam a Conecta x perguntas | 1% x 3 | 3% x 4 | 8% x 5 |

Base: o seu dimensionamento (200 casas, 1.200 clientes, 4.000 membros) dá 6 clientes por casa: é o "baixo". As conversas reais tiveram 4, 5, 6 e 39 respostas. Mistura de planos: 60%, 30% e 10%. **No alto, todas as casas batem na franquia**, que corta o excesso: é o custo máximo sem pacote comprado.
| Casas | Uso | Respostas | Conecta | US$ assistente | US$ Conecta | US$ testes | US$ total | R$ total | R$ por casa | R$ por pessoa ativa | % da receita | Margem após IA (R$) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | baixo | 158 | 8 | 0,17 | 0,02 | 0,01 | 0,20 | 1,19 | 0,12 | 0,018 | 0,09% | 1.378 |
| 10 | medio | 1.166 | 32 | 1,30 | 0,09 | 0,02 | 1,41 | 8,41 | 0,84 | 0,044 | 0,61% | 1.371 |
| 10 | alto | 3.800 | 108 | 4,69 | 0,31 | 0,03 | 5,04 | 30,02 | 3,00 | 0,064 | 2,18% | 1.349 |
| 50 | baixo | 788 | 41 | 0,84 | 0,12 | 0,01 | 0,97 | 5,76 | 0,12 | 0,018 | 0,08% | 6.889 |
| 50 | medio | 5.828 | 162 | 6,50 | 0,47 | 0,02 | 6,98 | 41,62 | 0,83 | 0,043 | 0,60% | 6.853 |
| 50 | alto | 19.000 | 540 | 23,44 | 1,56 | 0,03 | 25,04 | 149,25 | 2,98 | 0,063 | 2,16% | 6.746 |
| 100 | baixo | 1.575 | 81 | 1,68 | 0,23 | 0,01 | 1,92 | 11,47 | 0,11 | 0,017 | 0,08% | 13.779 |
| 100 | medio | 11.655 | 324 | 12,99 | 0,94 | 0,02 | 13,95 | 83,13 | 0,83 | 0,043 | 0,60% | 13.707 |
| 100 | alto | 38.000 | 1.080 | 46,88 | 3,13 | 0,03 | 50,04 | 298,28 | 2,98 | 0,063 | 2,16% | 13.492 |
| 200 | baixo | 3.150 | 162 | 3,36 | 0,47 | 0,01 | 3,84 | 22,90 | 0,11 | 0,017 | 0,08% | 27.557 |
| 200 | medio | 23.310 | 648 | 25,98 | 1,88 | 0,02 | 27,88 | 166,16 | 0,83 | 0,043 | 0,60% | 27.414 |
| 200 | alto | 76.000 | 2.160 | 93,75 | 6,26 | 0,03 | 100,05 | 596,36 | 2,98 | 0,063 | 2,16% | 26.984 |

- Produção = assistente + Conecta. Testes = rodadas do painel (1, 2 e 4 por mês). Operação interna = zero.
- "Margem após IA" desconta só a IA. Cartão, impostos e infraestrutura: `CUSTOS_E_MARGEM.md`.
- **Correção:** a projeção anterior (R$ 16, 81 e 324 para 10, 50 e 200 casas) usava uma casa pequena para todas. A franquia inteira custa quase o dobro disso: R$ 30, 149 e 596. O uso médio fica pela metade.

## 5. O contador da #453
Provado com as funções reais contra um provedor simulado que falha de propósito (`tests/jornadas/11-contador-da-ia.spec.mjs`, 11 de 11).
| Situação | Resultado |
|---|---|
| Tokens de entrada e saída | gravados como o provedor informa |
| Resposta descartada, vazia ou refeita | contada; não gasta a franquia da casa |
| Nova tentativa | cada pedido contado; só o que respondeu custa |
| Falha antes de cobrar (400, 402, 429, 500, 503) | **reserva liberada inteira: custo zero** |
| Oito simultâneas; 160 no banco | soma exata; o teto não é furado |
| Assistente, Conecta e testes | as três passam por aqui; um teste impede rota nova sem contador |
| Contagem dupla | não: cada operação tem uma linha e fecha uma vez; repetir o fechamento não muda nada |
| Conta final | chamadas contadas = pedidos que chegaram ao provedor; nenhuma linha aberta |

**Três defeitos meus, achados aqui e corrigidos na própria #453:**
1. Custo não informado ou tempo esgotado contava a reserva cheia, US$ 0,01: de 5 a 13 vezes o real. Agora vale tokens x preço ou a estimativa daquele pedido, marcada como estimada.
2. A reserva não cobria uma casa com tudo no máximo e resposta refeita. Subiu para US$ 0,012; um teste monta o pior caso pelo código.
3. O segredo `CONECTA_MODELS` aceitava qualquer modelo, inclusive caro. Agora só os da tabela de preços.

**Limites do que foi provado:** se o servidor cair no meio, a linha fica aberta e conta US$ 0,012. O custo informado pelo OpenRouter de verdade só se confere na janela B, comparando o painel com a página de atividade deles.

## 6. Limites recomendados: ajustar
| Limite | Antes | Agora | Por quê |
|---|---|---|---|
| Mês | US$ 15 | **US$ 15** | 3 vezes o uso alto de 10 casas; cobre 30 casas no alto e cerca de 100 no médio |
| Dia | US$ 3 | **US$ 1,50** | 9 vezes o dia médio de 10 casas no alto; uma falha leva 10 dias, e não 5, para gastar o mês |
| Casa, mês | US$ 7,50 | **US$ 6** | Premium inteiro custa US$ 2,41; sobra para cinco pacotes de 500 |
| Casa, dia | US$ 1 | **US$ 1** | cerca de 700 respostas: aguenta o dia de venda de um ritual |
| Pessoa, 24 h | 80 | **60** | o dia mais intenso real teve cerca de 20 |
| Conecta / testes | 20% / 10% | **20% / 5%** | 5% paga 80 rodadas de teste |
| Avisos | 50, 80, 100% | **50, 75, 90, 100%** | mais tempo para decidir |

**Quando crescer:** teto do mês = US$ 0,60 por casa pagante, nunca menos de US$ 15; dia = 10% do mês. Dá US$ 30 com 50 casas, 60 com 100 e 120 com 200: até 2,6% da receita e 20% acima do uso alto. Mudança manual, na tela, junto com o limite da chave no OpenRouter.
**No limite:** param primeiro os testes (80% do mês), depois a Conecta (90%) e só no fim a assistente; a mensagem do cliente vai para a casa, com aviso.
**Rever com dado real** 30 dias depois de abrir.
