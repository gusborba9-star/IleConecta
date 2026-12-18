# Separação Development / Preview / Production — solução técnica (P0)

Situação encontrada em 17/12/2026: `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (únicas variáveis do projeto Vercel) valem para production, preview e development, todas apontando para o Supabase de produção. Nada foi alterado.

## Regras vigentes até a solução existir
1. Nenhum teste manual, funcional ou operacional em Preview/Development.
2. Validação de banco só em Postgres local isolado com dados sintéticos (`supabase/verify`, `node supabase/verify/verify_0231.mjs`).
3. Testes de interface automatizados usam servidor local e mocks (suíte Playwright do CI), nunca o banco hospedado.
4. Previews servem apenas para conferir visual/build, sem login e sem ações.

## Solução proposta (a executar na preparação de infraestrutura)
| Alvo | Supabase | Variáveis |
|---|---|---|
| Production | projeto atual `filsjhnfrpnqukedlkhf` | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (só target production) |
| Preview | projeto de homologação (novo, Free) ou ramificação Supabase (exige Pro) | mesmas chaves, **só target preview**, valores do projeto de homologação |
| Development | Supabase local (`supabase start`) ou o mesmo de homologação | só target development |
Requisitos de homologação: aplicar o conjunto completo de migrations/rollouts; segredos próprios (provedores em modo teste, `app_secrets`, webhooks Stripe de teste com endpoint próprio); dados sintéticos; e-mail de envio bloqueado ou redirecionado; rotinas pg_cron que chamam funções de borda desligadas ou apontando para a homologação; função de borda `video` com provedor de teste.
Verificação pós-separação: listar variáveis por target (somente nomes e host) e confirmar hosts diferentes; teste automático no CI que falha se uma build de Preview contiver o host de produção.
Proteção imediata sem custo, a decidir na preparação: restringir a variável aos targets production (Previews passam a não ter backend). Não aplicado por alterar configuração hospedada.
