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


## Camada 1 implementada em código (18/12/2026, sem alterar configuração hospedada nem criar projeto)
`src/lib/envGuardCore.js` (+ uso em `src/lib/supabase.ts`, `api/casa.js`, `api/sitemap.js`): se a URL do Supabase for a de produção, **só** `ileconecta.com.br`, `www.ileconecta.com.br` e `ile-conecta.vercel.app` (no navegador) ou `VERCEL_ENV=production` (nas rotas de servidor) a usam. Em qualquer outro endereço (preview da Vercel, localhost, domínio parecido) o app abre em **modo demo, sem backend**. Estrito: sem escape por variável. Homologação futura (URL de outro projeto), mock e Postgres local seguem livres. Teste: `tests/env-guard.test.mjs` (hosts parecidos como `ileconecta.com.br.evil.com` são negados).
Efeito: mesmo com as variáveis ainda iguais nos três targets, um Preview/Development deixa de gravar ou ler produção. A guarda é defesa em profundidade, NÃO substitui a camada 2.
Limites honestos: (a) não cobre quem chama a API de produção direto com a chave pública (isso é a RLS); (b) Preview passa a ser só visual/demonstração; (c) as variáveis hospedadas continuam iguais até a camada 2.

## Camada 2 (isolamento efetivo; exige autorização/contratação)
Recomendação: **projeto Supabase de homologação separado (Free) + variáveis por target** conforme a tabela acima; alternativa com ramificação exige Pro. Passos: criar o projeto, aplicar o conjunto completo de migrations, segredos de teste próprios, e-mail bloqueado, pg_cron das rotinas de borda desligado ou apontado à homologação, dados sintéticos; separar as variáveis por target (production x preview/development) e conferir hosts diferentes. Mais barata e imediata: restringir as variáveis ao target production (Preview sem backend) — já é o comportamento obtido pela camada 1.
