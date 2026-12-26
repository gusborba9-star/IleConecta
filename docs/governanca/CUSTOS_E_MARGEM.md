# Custos e margem — 26/12/2026

Preços públicos lidos em 26/12/2026; dólar a R$ 5,65 (fechamento da semana). **Fora da conta:** impostos seus, contador, marketing, vídeo (Plus ainda não é vendido) e a taxa do OpenRouter na compra de créditos.

## Custo fixo por mês
| Item | US$ | R$ | Precisa na abertura? |
|---|---:|---:|---|
| Supabase Pro | 25 | 141 | sim |
| Vercel Pro, 1 pessoa | 20 | 113 | sim: o plano gratuito não cobre uso comercial |
| Backblaze B2 | 0 | 0 | sim: abaixo de 10 GB |
| GitHub | 0 | 0 | repositório público |
| **Total** | **45** | **254** | |
| PITR | +100 | +565 | **não** |

## Custo variável
| Item | Valor | Quem paga |
|---|---|---|
| Cartão | 3,99% + R$ 0,39 | na venda da casa, **a casa** (o Stripe cobra direto dela); na mensalidade do plano, a plataforma |
| Pix | 1,19% | idem |
| Connect | sem taxa para a plataforma, porque o Stripe cobra as casas direto | — |
| Resposta da IA, uso real (6.737 tokens lidos e 161 escritos em média, 40 respostas de teste) | R$ 0,0043 | plataforma |
| Resposta da IA, pior caso (casa cheia, resposta máxima) | R$ 0,0184 | plataforma |

## O que sobra de cada plano (pago no cartão)
| Plano | Preço | Cartão | IA: uso médio até o fim da franquia | IA: pior caso | Sobra | Sobra no pior caso |
|---|---:|---:|---:|---:|---:|---:|
| Essencial (100) | 89,90 | 3,98 | 0,43 | 1,84 | **85,50** | 84,09 |
| Profissional (500) | 179,90 | 7,57 | 2,13 | 9,18 | **170,20** | 163,15 |
| Premium (1.700) | 299,90 | 12,36 | 7,24 | 31,22 | **280,30** | 256,33 |

Pacotes de respostas: o de 500 custa no pior caso R$ 9,18 e é vendido a R$ 89,90.
**Comissão:** 4% de um serviço de R$ 100 = R$ 4,00; 15% de um ritual de R$ 100 = R$ 15,00. A tarifa do Stripe não sai daí.

## Leitura
- **Três casas no Essencial cobrem o custo fixo.** Com o PITR seriam dez.
- A IA não é risco de margem dentro da franquia. O risco é uso fora do previsto (falha ou ataque): por isso o teto no OpenRouter.
- **Teto recomendado para a abertura:** US$ 15 por mês, com alerta em 50% e 80%. Cobre cerca de 4.500 respostas no pior caso ou 19.000 no uso médio.
- Quando rever: 100 casas pagantes, banco acima de 8 GB, arquivos acima de 100 GB, ou IA acima de 5% da receita.
