# Custos e margem — 26/12/2026

Preços públicos lidos em 26/12/2026; dólar a R$ 5,65 (fechamento da semana). **Os R$ 254 são só o piso técnico, não o custo total:** a projeção completa está no fim. Fora de tudo: marketing, seu trabalho, advogado e a taxa do OpenRouter na compra de créditos.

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
| Resposta da assistente (US$ 0,00078 a 0,00132, conforme o tamanho da casa) | R$ 0,005 a 0,008 | plataforma |
| Pergunta à Conecta (27.700 tokens: a base de conhecimento inteira) | R$ 0,017 | plataforma |

## O que sobra de cada plano (pago no cartão)
| Plano | Preço | Cartão | IA: uso médio até o fim da franquia | IA: pior caso | Sobra | Sobra no pior caso |
|---|---:|---:|---:|---:|---:|---:|
| Essencial (100) | 89,90 | 3,98 | 0,50 | 1,34 | **85,42** | 84,58 |
| Profissional (500) | 179,90 | 7,57 | 3,53 | 6,72 | **168,80** | 165,61 |
| Premium (1.700) | 299,90 | 12,36 | 14,38 | 22,83 | **273,16** | 264,71 |
| Plus (3.400, fora da venda; a tabela não inclui o vídeo) | 499,00 | 20,30 | 28,76 | 45,66 | **449,94** | 433,04 |

Pior caso: casa com tudo no máximo (19 mil tokens por resposta). Pacotes de respostas: o de 500 custa até R$ 6,72 e é vendido a R$ 89,90.
**Comissão:** 4% de um serviço de R$ 100 = R$ 4,00; 15% de um ritual de R$ 100 = R$ 15,00. A tarifa do Stripe não sai daí.

## Leitura
- **Três casas no Essencial cobrem o piso técnico**; com contador e imposto, seis. O PITR somaria outras sete.
- A IA não é risco de margem dentro da franquia. O risco é uso fora do previsto: controlado pelo orçamento (0251, `LIMITES_CONSUMO_IA.md`) e pelo limite da chave no OpenRouter.
- **O teto de US$ 15 cobre 30 casas usando a franquia inteira, ou cerca de 100 em uso médio.** Regra para subir: US$ 0,60 por casa pagante, nunca menos de US$ 15 (`AUDITORIA_CUSTO_IA.md`).
- O piloto de 30 dias (`PILOTO_IA_30_DIAS.md`) troca estas estimativas por consumo medido.
- Quando rever: 100 casas pagantes, banco acima de 8 GB, arquivos acima de 100 GB, ou IA acima de 5% da receita.

## Projeção completa por mês
Cenários com 60% Essencial, 30% Profissional e 10% Premium, todas usando a franquia inteira de IA. **Estimativa, não medição:** o uso real só aparece depois de abrir.
| | 10 casas | 50 casas | 200 casas |
|---|---:|---:|---:|
| Receita dos planos | 1.379 | 6.895 | 27.580 |
| Tarifa do cartão | 59 | 295 | 1.178 |
| IA (franquia inteira) | 30 | 149 | 596 |
| Supabase e Vercel | 254 | 254 | 424 (máquina maior, reserva de US$ 30) |
| E-mail | 0 | 113 | 198 |
| Cópia externa | 0 | 6 | 11 |
| Monitoramento | 0 | 0 | 147 (serviço externo de erros, opcional) |
| Contador (estimado) | 200 | 300 | 500 |
| Imposto, faixa menor (Anexo III) | 83 | 414 | 2.309 |
| **Sobra** | **753** | **5.364** | **22.217** |
| Sobra com a faixa maior (Anexo V: 214, 1.069 e 4.589) | 622 | 4.709 | 19.937 |

Comissões, créditos, destaque e impulsionamento ficam fora da receita: são ganho a mais.

**Item a item**
- **Arquivos:** o Pro inclui 100 GB; com cerca de 1 MB por foto, são 100 mil fotos. Depois, US$ 0,0213 por GB.
- **Tráfego:** o Pro inclui 250 GB saindo do Supabase. Estimativa com 5.400 contas, 20 visitas e 2 MB de fotos: 216 GB. É o primeiro limite que deve apertar; depois, US$ 0,09 por GB.
- **E-mail:** o plano grátis do Resend para em **100 por dia**. Um dia de muitos cadastros e avisos de segurança o esgota: contratar o de US$ 20 na abertura pública ampla, não no convite às primeiras casas.
- **Vídeo (só o Plus, ainda não vendido):** 3.000 minutos por casa. No LiveKit, o grátis cobre 5.000 minutos no total e **para de funcionar** ao acabar; o pago custa US$ 50 e inclui 150 mil. No Daily, 10 mil grátis e depois US$ 0,004 por minuto: até US$ 12 por casa. Com o Plus a R$ 499, o vídeo fica abaixo de 15% do preço: no pior caso sobram R$ 365 antes de impostos (cartão 20,30, assistente 45,66, vídeo 67,80). **O Daily já está cadastrado e testado (24/11), e o proprietário informou ter créditos nele.** Para começar, ele é o melhor principal: o LiveKit pago só compensa a partir de 7 ou 8 casas Plus no limite. Hoje o painel aponta para o LiveKit; trocar junto com o teste de 3 aparelhos.
- **Monitoramento:** painel de saúde, alertas e vigia do backup já são nossos, sem custo.
- **Imposto:** 6% ou 15,5% na primeira faixa do Simples, conforme a folha de pagamento; sobe acima de R$ 180 mil por ano. Como pessoa física a conta é outra. **Quem define é o contador**, junto com a escolha entre pessoa física e CNPJ.
- **Contestação e inadimplência** na cobrança dos planos: a plataforma responde. Reservar 1% da receita até haver histórico.
