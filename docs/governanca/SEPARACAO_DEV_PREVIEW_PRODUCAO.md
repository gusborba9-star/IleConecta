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


## Camada 1b — proteção na construção (20/12/2026, em código; nada hospedado alterado)
`vite.config.ts` usa `shouldBlockProdBackend` (`src/lib/envGuardCore.js`): quando `VERCEL_ENV` é `preview` ou `development` e a URL do Supabase é a de produção, a construção troca `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` por vazio. Prova: construção com `VERCEL_ENV=preview` → 0 ocorrências da referência de produção e da chave no pacote; com `production` → presentes. Vale só para NOVAS publicações.

## Contenção dos Previews já existentes (preparada, NÃO aplicada)
Situação medida em 20/12/2026: 301 deployments (105 production, 196 preview — 181 anteriores à #413, sem a guarda), 422 aliases (304 órfãos). Passos, em ordem, cada um só com autorização do proprietário:
1. Restringir `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` ao target production (novos Previews já saem sem backend pela camada 1b; isto elimina a dependência dela).
2. Ativar proteção de deployment para previews (`ssoProtection` com `deploymentType: "preview"` ou equivalente): os 181 antigos passam a exigir login da Vercel. Retroatividade sobre deployments existentes é hipótese: testar em UM preview antigo antes de contar com ela.
3. Se a proteção não alcançar os antigos: remover os 181 previews pré-#413 (inventário em `inventario_deployments.csv`, entregue ao proprietário) — nunca o deployment de produção `dpl_GFhAcQMMc8V2UTU2CEEHpkeNi4wg` nem os 4 aliases de produção.
4. Limpar os 304 aliases órfãos (apontam para deployments que respondem 404).
Verificação após cada passo: listar variáveis por target (só nomes e host) e abrir um preview antigo sem login.

## Leitura somente-leitura em 23/12/2026 (Vercel, nenhuma alteração)
`VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (chave publicável, não secreta) continuam com os alvos **production, preview e development** — o passo 1 da contenção NÃO foi aplicado. Os Previews NOVOS continuam protegidos pela guarda de build (#413, `envGuardCore`); os antigos seguem sem proteção. Plano do time: Hobby. A contenção continua dependendo de autorização (passos 1–4 acima); nada além do que não altera configuração hospedada pode ser feito.

**Procedimento técnico completo, evidências de 23/12 e contenção dos 181 previews: `ISOLAMENTO_VERCEL_E_PREVIEWS.md` (script `scripts/vercel/isolamento.mjs`, testado, nada aplicado).**
