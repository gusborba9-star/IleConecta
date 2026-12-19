# Painel de lançamento — 19/12/2026

Classificação: **L** = concluído/concluível localmente · **E** = depende de serviço ou teste externo · **P** = plano pago · **A** = autorização específica de produção.

## Pronto para promoção (preparado, não aplicado)
| Item | Pacote | Classe |
|---|---|---|
| 0231 (casa de conta excluída some da rede) + 0232 (indicação sem corrida) | `PLANO_APLICACAO_0231_0232_0233.md`, `DOSSIE_MIGRATION_0231.md`, ensaio local com reversão idêntica | A |
| 0233 (saúde do cron leve) | idem; **bloqueada** pela decisão de retenção do histórico do cron | A + decisão |
| **0234 + 0235 (rotinas de borda robustas e sem efeito duplicado)** | `PACOTE_PROMOCAO_0234.md`, `AUDITORIA_IDEMPOTENCIA_ROTINAS.md`, `verify_0234` 50/50, `verify_idempotencia_rotinas` 52/52, reversões testadas | A |
| Publicação `account-recovery`, `platform-billing`, `purge-files` (idempotência: link derivado, busca da cobrança anterior) | `AUDITORIA_IDEMPOTENCIA_ROTINAS.md` §3–4; validar a busca do Stripe em modo TESTE antes | A |
| Publicação `assistant-chat` (cache de prefixo, #411) | `PLANO_PUBLICACAO_ASSISTANT_CHAT.md` | A |
| Publicação `conecta` (base de conhecimento com "Visitas e interesse") | `knowledge.js` versionado | A |
| Publicação de `push-notify`, `purge-files`, `support-admin` (comparação de segredo em tempo constante) | `AUDITORIA_SEGURANCA_2026-12-19.md` §3 | A |
Ordem sugerida de promoção: export de segurança do proprietário → 0231+0232 → 0234+0235 → funções (assistant-chat, conecta, as 3 endurecidas) → 0233 após a decisão de retenção. Cada passo com reversão no pacote.

## O que bloqueia o lançamento de fato
1. **Planos pagos (P):** Supabase Free pausa o projeto após 1 semana de inatividade e não tem pausa evitável por garantia (ver `HEARTBEAT_SUPABASE.md`); o heartbeat é camada preventiva. Backup diário gerenciado e restauração a um ponto no tempo são recursos do plano Pro (confirmar no painel, como em `PREPARACAO_LANCAMENTO.md`); sem eles, a recuperação depende de export manual. Vercel: os termos do plano gratuito (Hobby) limitam uso comercial; para cobrar clientes, conferir os termos vigentes e contratar o plano adequado. Decisão e contratação do proprietário.
2. **Pagamentos reais (E+A):** conta e webhooks de produção, teste ponta a ponta com valor real mínimo, ativar `payments_enabled`. Hoje só modo TESTE.
3. **Teste de vídeo com 3 dispositivos (E):** `ROTEIRO_TESTE_VIDEO.md`; resposta do advogado sobre vídeo pendente (`MENSAGEM_ADVOGADO_VIDEO_2.md`).
4. **Teto de gasto de IA no provedor (E):** limite mensal no OpenRouter; o cache de prefixo (#411) reduz custo mas não foi medido porque não está publicado.
5. **Limpeza controlada dos dados de teste (A):** 2 reservas de outubro; fazer na hora do lançamento, com export antes.
6. **Ambientes separados (decisão):** a guarda de ambiente (#413) já impede Preview/Dev de usar produção; um projeto de homologação só é necessário se o proprietário quiser testar a API/Auth reais antes de publicar (hoje não há, ver `PARIDADE_LOCAL_SUPABASE.md`).
7. **Homologação da API/Auth reais (E):** PostgREST/GoTrue não rodam neste ambiente (hosts bloqueados); precisa de máquina com Docker ou liberação dos hosts.

## Concluído localmente nesta etapa (L)
Timeouts do `pg_net` (causa, solução e prova local); nivelamento das rotinas do agendador (nova comparação); auditoria de segurança do banco como verificação permanente; endurecimento de 3 funções; build: entrada de 263 KB para 148 KB gz recarregados a cada publicação (vendors separados e cacheáveis; total igual) e correção de uma classe CSS inválida do painel (`[&_label>>select]`, que nunca teve efeito).

## Custos de serviços externos (identificados, sem alteração)
- IA: franquia oficial 100/500/1.700/3.400 mensagens; cache de prefixo pronto e não publicado; falta o teto no provedor.
- Vídeo: minutos por plano com contagem em `video_usage`; custo real depende do provedor (LiveKit) e do teste de 3 dispositivos.
- Notificações e e-mail: consumo ainda não medido; medir no primeiro mês de uso real e reavaliar as franquias.
- Supabase/Vercel: Free hoje; ver item 1.
