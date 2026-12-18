# Plano de publicação da função `assistant-chat` (cache do prefixo) — PR #411

Status: **preparado; NÃO publicar** antes de: PR #411 integrado sobre a nova main com CI do SHA final verde, e confirmação específica do proprietário. Não altera segredos, limites comerciais nem pagamentos.

## Compatibilidade verificada (documentação do OpenRouter, consultada em 17/12/2026)
- Mensagem de sistema em partes de texto com `cache_control: {type: "ephemeral"}` é suportada; modelos Anthropic exigem o marcador, OpenAI usa cache automático por prefixo (sem configuração; o marcador não é necessário para ele).
- Mínimo cacheável: **Haiku 5.5 = 512 tokens**; **OpenAI = 1.024 tokens**. Os modelos em uso são `anthropic/claude-haiku-5.5` e `openai/gpt-6-luna` (`DEFAULT_MODELS`). A parte fixa da menor casa possível já passa de 1.024 tokens (≈ 7,6 mil letras; teste `tamanho mínimo para cache`).
- O uso vem em `prompt_tokens_details.cached_tokens` (lido do cache) e `cache_write_tokens` (gravado). A função registra `assistant_cache` com `prompt`, `cached`, `written`, `pct` (só no registro de funções, sem dado pessoal).
- A página do OpenRouter não diz o que acontece com o marcador num provedor sem suporte: por isso há **fallback**: se o provedor responder 400/422, a função repete UMA vez com a mensagem de sistema em texto simples (sem cache) e registra `assistant_cache_fallback`.
- Aviso do OpenRouter: para Gemini convém manter conteúdo dinâmico fora do bloco cacheado — já é o desenho (dinâmico fica na segunda parte).

## Validações comparativas feitas (tests/assistant-cache.test.mjs, 12 testes)
Mesmas linhas de prompt antes e depois em 8 cenários (casa completa, mínima, sem pagamento, com desconto, só eventos, só serviços, evento esgotado, com aviso pendente): nenhuma regra, instrução, informação ou capacidade perdida; só a ordem muda. Ordem relativa preservada dentro de cada bloco. Parte fixa independe de hora, vagas, horários livres e aviso de passagem; casas diferentes nunca compartilham a parte fixa. Formato com e sem cache e leitura dos campos de uso testados.

## Procedimento de publicação (após autorização)
1. Merge do #411 na main (ver efeito de deploy do site no PR) e SHA final registrado.
2. Actions → "Deploy Edge Functions (manual)" → função `assistant-chat` (publica a partir da main, `--no-verify-jwt` como hoje).
3. Conferir versão nova (hoje v64, hash ezbr 56740bc0…).
4. Administração → "Teste da assistente" com a chave real (conversa de teste; não grava) e ver no registro da função o `assistant_cache`: na 1ª chamada `written` > 0, nas seguintes `cached` > 0 em poucos minutos (TTL de 5 min).
5. Só então registrar a economia medida (fração em cache e custo) no Roadmap.

## Reversão
Reexecutar o workflow a partir de um commit anterior à mudança (checkout da main antes do merge do #411; SHA 130bc9c… tem a versão anterior) ou reverter o PR e publicar de novo. A função anterior não depende de banco: reversão imediata, sem migration.

## Riscos residuais
Economia depende do provedor aplicar o cache (não garantido); texto das respostas pode variar levemente por ser modelo de linguagem, mas o prompt tem as mesmas linhas.
