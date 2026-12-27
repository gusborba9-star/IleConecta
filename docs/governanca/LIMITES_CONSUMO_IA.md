# Limites de consumo de IA (assistente e Conecta) — 26/12/2026

## Camadas de limite (do código ao provedor)
| Camada | Limite | Onde | Estado |
|---|---|---|---|
| Mensagem do usuário | 1.000 caracteres | `assistant-chat/logic.js` `MAX_USER_CHARS` | em produção |
| Resposta | 1.500 caracteres; `max_tokens` 1.500 (modelo com raciocínio baixo) ou 600 | `logic.js` / `index.ts` | em produção |
| Franquia oficial por plano | 100 / 500 / 1.700 / 3.400 mensagens | decisão do proprietário de 24/11/2026; contagem no banco | em produção |
| Cache de prefixo (menos tokens repetidos) | #411 | `assistant-chat` v65 versionada | **não publicada** (autorização) |
| **Orçamento da IA** | teto de US$ 15 no mês e US$ 3 no dia, com reserva antes de cada chamada | migration 0251, `aiBudget.js`, tela Orçamento da IA | **testado; entra com as janelas A e B** |
| Limite da chave no provedor | US$ 15 por mês, na própria chave | painel do OpenRouter | **ação do proprietário**: vale já, antes das janelas |

## Custo de pior caso (por mensagem)
Entrada ≤ ~1.000 caracteres + contexto fixo; saída ≤ 1.500 tokens. O pior caso mensal por casa é a franquia do plano × custo da mensagem máxima. Com o teto no provedor, o dano total é limitado ao teto, independentemente de abuso ou bug.

## Orçamento da IA (0251)
**O que estava errado:** a franquia contava só a resposta entregue. Resposta descartada, refeita, tempo esgotado, Conecta e teste do painel custavam e não apareciam em lugar nenhum. Não havia teto geral.

**Como funciona:** toda chamada ao modelo reserva US$ 0,01 antes de sair (cerca de 3 vezes o pior caso de uma chamada) e troca pelo custo real que o OpenRouter informa. Custo desconhecido continua valendo o reservado. 160 pedidos simultâneos contra um teto de US$ 1: passaram 100, nem um a mais.

| Limite | Valor inicial | Quando atinge |
|---|---|---|
| mês / dia | US$ 15 / US$ 3 | a IA para; a mensagem do cliente vai para a casa, com aviso a ela; o cliente lê que a casa responde por ali |
| casa, no mês / no dia | US$ 7,50 / US$ 1 | para só naquela casa, do mesmo jeito |
| pessoa, em 24 h | 80 respostas, somando todas as casas | "muitas mensagens, aguarde" |
| pedidos por minuto, no total | 60 | recusa o excesso (laço ou abuso) |
| Conecta | 20% do teto; para aos 90% do mês | "indisponível agora", com o caminho do Suporte. O aviso de risco de vida não depende da IA |
| testes do painel | 10% do teto; param aos 80% do mês | o teste mostra o motivo |

- **Avisos ao dono:** 50%, 80%, 100%, teto do dia, casa no limite e ritmo anormal; um por período.
- **Falha no controle:** recusa. Sem conseguir reservar, não consome.
- **Quem muda:** só o dono, com motivo e auditoria. Aumentar o teto vale na hora.
- **Créditos comprados não furam o teto.** Se o teto parar uma casa com saldo, o crédito dela não é gasto, mas ela pagou para usar: aos 80%, decidir se aumenta.

**Só o US$ 15 é decisão sua; os outros valores são meus** e podem ser mudados na tela.

## Segunda trava: a chave no OpenRouter
Na chave usada pelo Ilê Conecta: *Credit limit* 15, *Reset* mensal. É independente do nosso código e já vale antes das janelas. Se ela agir, a assistente responde "tente de novo" e a mensagem fica no chat, sem o aviso caprichado. Os dois meses viram no mesmo instante (UTC).
