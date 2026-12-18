# Preparação para o lançamento — Vercel Pro, Supabase Pro e checklist de pré-lançamento

Estado em 17/12/2026. Nada aqui foi contratado ou alterado: é o roteiro para a etapa formal de preparação comercial. Valores de planos NÃO estão neste documento: conferir nas páginas oficiais da Vercel e do Supabase no dia da contratação.

## 1. O que o Pro resolve (e o que não)
| Tema | Hoje (Free) | Com Pro |
|---|---|---|
| Pausa por inatividade do Supabase | risco; mitigado por atividade das rotinas e conferência semanal | não se aplica |
| Backups | sem backup diário gerenciado para restauração | backups diários (e restauração a um ponto no tempo, como complemento pago) — confirmar no painel |
| Proteção contra senhas vazadas (Auth) | indisponível no Free | disponível; ligar na migração |
| Ramificação do banco (homologação) | indisponível | permite ambiente isolado por branch |
| Limites de uso (banco, arquivos, funções, banda) | os do Free | maiores; conferir antes do lançamento |
| Vercel: uso comercial, equipe, limites | plano atual do time | Pro para operação comercial (conferir termos de uso do plano atual) |

## 2. Requisitos de contratação (responsável: proprietário)
1. Organização Supabase e time Vercel com o titular correto e forma de pagamento da empresa/operador (ver `/areas` do operador: pessoa física hoje, CNPJ futuro).
2. Decidir, antes de contratar, o ambiente de homologação (projeto Supabase separado ou ramificação): ver `SEPARACAO_DEV_PREVIEW_PRODUCAO.md`.
3. Autorização específica para: upgrade Supabase, upgrade Vercel, e janela de manutenção.

## 3. Checklist de migração (executor, após autorização)
- [ ] Backup lógico completo antes (export do esquema e dos dados) e conferência de restauração em banco descartável.
- [ ] Registrar versões: SHA da main, versões das 11 funções de borda, `schema_migrations`, impressão digital (`supabase/verify/audit/fingerprint.sql`) antes e depois.
- [ ] Upgrade do plano (nada muda no projeto, URL e chaves permanecem).
- [ ] Ligar proteção de senhas vazadas no Auth.
- [ ] Revisar limites de e-mail do Auth e SMTP próprio (SPF/DKIM do domínio).
- [ ] Conferir cron (38 rotinas) e segredos (`app_secrets`, Vault, segredos das funções) sem mostrar valores.
- [ ] Configurar monitor externo da página e da função de saúde; alertas por e-mail.
- [ ] Separar Development/Preview/Production (variáveis por alvo, hosts diferentes).
- [ ] Rotacionar a chave da OpenRouter e definir teto de gasto mensal (ação do proprietário).
- [ ] Apagar funções inertes `stripe-check` e `asaas-sandbox-check`.
- [ ] Limpeza de dados de teste (2 reservas "confirmada" sem pagamento de outubro, casa e contas de teste, pedidos de teste) — com autorização.
- [ ] Pagamentos reais: só com autorização expressa; conferir webhook de produção do Stripe, modo, idempotência e conciliação antes.

## 4. Variáveis e segredos (somente nomes)
Vercel: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (chave pública). Supabase (segredos das funções): chaves do provedor de pagamento, `OPENROUTER_API_KEY`, segredos de webhook do vídeo (Daily/LiveKit), chave de e-mail, segredo do cron. Valores nunca vão para o repositório nem para o chat.

## 5. Vídeo (beta) — critérios para sair do beta
Teste real com 3 dispositivos (dono, coanfitrião/moderador, participante pagante), roteiro em `ROTEIRO_TESTE_VIDEO.md`; conferência do consumo em Administração (consumo por casa); validação do provedor configurado; mensagem ao advogado (`MENSAGEM_ADVOGADO_VIDEO_2.md`) respondida.
