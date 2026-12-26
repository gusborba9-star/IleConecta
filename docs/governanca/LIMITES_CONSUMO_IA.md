# Limites de consumo de IA (assistente e Conecta) — 19/12/2026

## Camadas de limite (do código ao provedor)
| Camada | Limite | Onde | Estado |
|---|---|---|---|
| Mensagem do usuário | 1.000 caracteres | `assistant-chat/logic.js` `MAX_USER_CHARS` | em produção |
| Resposta | 1.500 caracteres; `max_tokens` 1.500 (modelo com raciocínio baixo) ou 600 | `logic.js` / `index.ts` | em produção |
| Franquia oficial por plano | 100 / 500 / 1.700 / 3.400 mensagens | decisão do proprietário de 24/11/2026; contagem no banco | em produção |
| Cache de prefixo (menos tokens repetidos) | #411 | `assistant-chat` v65 versionada | **não publicada** (autorização) |
| Teto mensal de gasto no provedor | recomendado: US$ 15 na abertura (`CUSTOS_E_MARGEM.md`) | painel do OpenRouter | **ação do proprietário** |

## Custo de pior caso (por mensagem)
Entrada ≤ ~1.000 caracteres + contexto fixo; saída ≤ 1.500 tokens. O pior caso mensal por casa é a franquia do plano × custo da mensagem máxima. Com o teto no provedor, o dano total é limitado ao teto, independentemente de abuso ou bug.

## Recomendação (decisão do proprietário)
1. Definir no OpenRouter um limite de crédito/gasto mensal e alerta em 50/80 %.
2. Chave dedicada ao Ilê Conecta (revogável sem afetar outros usos).
3. Publicar `assistant-chat` com cache de prefixo e medir o custo real no primeiro mês; reavaliar as franquias.
4. Nada disso altera preços ou planos.
