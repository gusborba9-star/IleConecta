# Diretriz definitiva: construção e validação 100% locais, produção preservada

Decisão do proprietário (19/12/2026): construir, corrigir, testar e validar a plataforma inteira no ambiente local do executor, **sem contratar o Supabase Pro e sem criar outro projeto Supabase hospedado durante a construção**. O projeto `IleConecta` (`filsjhnfrpnqukedlkhf`) é a produção e só recebe alteração validada **e** autorizada especificamente. Isto substitui, para a fase de construção, a proposta de homologação hospedada (`ESPECIFICACAO_PROJETO_HOMOLOGACAO.md`, opções A/B), que fica guardada para o pré-lançamento.

## 1. Diagnóstico do ambiente local (medido em 19/12/2026)
| Recurso | Situação | Consequência |
|---|---|---|
| Máquina | 2 CPUs, 8 GB de RAM, disco com ~29 GB livres | suficiente para Postgres + Deno + Node em paralelo moderado |
| PostgreSQL | **16** local (porta 5544, dados em `/var/tmp/pgd`) | produção usa 17: diferenças de major conhecidas (nenhuma encontrada até aqui; o fingerprint compara por objeto) |
| Extensões | `pgcrypto`, `uuid-ossp`, `pg_trgm`, `btree_gist` reais; **`pg_cron`, `pg_net`, `supabase_vault` simulados** (stubs do harness) | agendamento, chamadas HTTP do banco e cofre são simulados |
| Docker | cliente instalado, **sem daemon** e **registros de imagens bloqueados** pela rede (Docker Hub, ECR, GHCR) | **`supabase start` (pilha oficial) não é possível aqui** |
| Deno (Edge Functions) | **disponível via npm** (`npm i deno`, v2.9) | as funções de borda rodam de verdade (E2E de pagamentos e da assistente) |
| Auth (GoTrue) | **não** está rodando; o harness simula `auth.users`, `auth.uid()` e o papel por sessão | testes de RLS usam o papel/JWT simulados no banco; fluxo real de login/e-mail não é exercitado |
| PostgREST | **não** está rodando; `supabase/verify/e2e/restShim.mjs` traduz as chamadas do supabase-js para SQL | cobre as funções de borda, mas não é o PostgREST real (cabeçalhos, `Prefer`, filtros avançados, limites) |
| Storage / Realtime | **não** há | upload/URLs assinadas e canais ao vivo só são testáveis por contrato/mocks e, depois, em produção controlada |
| Persistência | o processo do Postgres **não sobrevive a pausas** do ambiente; o diretório de dados sim | subir com `scripts/local/subir_postgres.sh` antes de qualquer rotina |
| Rede de saída | só gerenciadores de pacotes e GitHub; sem OpenRouter, Stripe, Daily, Resend | integrações externas são simuladas (tabela 3) |
Resumo: hoje temos **PostgreSQL real + Deno real + simuladores**; **não** temos a pilha completa do Supabase. Aproximar-se dela (PostgREST e GoTrue reais como binários) depende de baixar binários do GitHub; isso foi bloqueado pelo classificador do ambiente nesta sessão e **aguarda decisão do proprietário** (ver seção 7).

## 2. Rotina reproduzível (`node scripts/local/rotina_completa.mjs`)
1. Postgres de pé (`scripts/local/subir_postgres.sh`).
2. **Reconstrução completa** do banco (migrations 0001–última, com privilégios padrão do Supabase) + **seed sintético** + **fingerprint** (3.070+ objetos).
3. **Unitários** (`tests/*.test.mjs`, 1.081+).
4. **Verificações de banco** de cada migration/rollout (`supabase/verify/verify_*.mjs`: regressão, permissões, RLS, gatilhos, corrida/idempotência, rollback).
5. **E2E das Edge Functions** reais no Deno: pagamentos (Stripe simulado) e assistente.
6. **Ensaio de migrations pendentes** (hoje 0231/0232) com rollback e comparação de fingerprint.
`--rapida` pula 4 e 5. Saída: PASS/FAIL por etapa, tempo e a cauda do erro. Verificações históricas **superadas** ficam listadas no próprio script com o motivo (hoje: `verify_rollout_99`, que espera passos que nunca existiram; o estado hospedado é provado por fingerprint, mais forte).
Comparação com o hospedado: `supabase/verify/fingerprint.sql` no hospedado (somente leitura, por mim) + `scripts/nivelamento/comparar.mjs`.

## 3. Integrações: o que se simula e o que exige validação real depois
| Integração | Local | Validação real posterior (custo/dependência) |
|---|---|---|
| Stripe (Connect, Checkout, webhooks, reembolso) | `fakeStripe.mjs` + núcleo real | Stripe **teste** já existe e é grátis; ensaio com dinheiro real só no lançamento, com autorização |
| OpenRouter (IA) | modelo injetado/fake nos E2E e eval de prompts | chamadas reais custam: teto de gasto próprio, ensaio curto |
| Daily/LiveKit (vídeo) | adaptadores com contrato e assinatura de eventos simulados | teste com 3 dispositivos (seu) |
| Resend (e-mail) | adaptador e fila simulados | envio real de teste (domínio verificado) |
| Web Push | `push-notify` com payload simulado | aparelho real |
| Auth (login, e-mail de confirmação, senha) | papel/JWT simulados no banco | produção controlada ou GoTrue real (seção 7) |
| Storage / Realtime | contratos e mocks | produção controlada |
| pg_cron / pg_net / Vault | stubs; lógica das rotinas testada chamando a função direto | conferência das agendas em produção após cada promoção |

## 4. Pacote de promoção (um por etapa validada)
Gerado por mim ao fim de cada etapa e entregue a você, **sem executar nada hospedado**: SHA de origem; migrations e funções de borda envolvidas (com hash do manifesto e fingerprint esperado); dependências e ordem; impactos (usuários, custo, desempenho); backup/export necessário; plano passo a passo; smoke tests; reversão (scripts de rollback já ensaiados); resultado da rotina completa. Modelo em `PACOTE_PROMOCAO_MODELO.md`. **Aplicar ou publicar em produção exige sua autorização específica por item.**

## 5. Custos
Sem novo projeto, sem Pro, sem alteração de plano. Custos inevitáveis de serviços externos (IA, vídeo, e-mail) ficam fora da construção: ensaio real só no pré-lançamento, cada um com teto e registro próprios (OpenRouter com limite mensal; Daily/LiveKit com limite de minutos já existente na plataforma).

## 6. Limitações técnicas e riscos desta estratégia (para sua ciência)
1. Postgres 16 local × 17 em produção; extensões simuladas. Mitigação: fingerprint por objeto e conferência pós-promoção.
2. Auth, PostgREST, Storage e Realtime reais não rodam aqui: falhas de integração entre eles só aparecem em produção. Mitigação: promover em passos pequenos, com smoke tests e reversão pronta; e opcionalmente a seção 7.
3. O plano Free pausa o projeto após 1 semana sem atividade; as 38 rotinas do cron geram atividade contínua, mas é preciso conferir o painel semanalmente (item já no pré-lançamento).
4. Sem Pro, não há backup diário nem ponto de restauração: **o export de segurança antes de cada promoção é obrigatório**.
5. Divergência acumulada entre o local e a produção é o maior risco: a matriz de nivelamento é atualizada a cada integração (`NIVELAMENTO_CONTINUO.md`).

## 7. Decisão pendente que melhora a fidelidade (sem custo)
Baixar do GitHub **PostgREST** (binário de release) e compilar **GoTrue/auth** (`go install`, módulos via proxy do Go) dentro de `/opt` do ambiente, para rodar Auth e API REST reais contra o Postgres local. O classificador de segurança do ambiente bloqueou o download/compilação automaticamente; preciso que você autorize explicitamente (ou libere os hosts necessários nas permissões de rede). Sem isso, seguimos com o harness atual.
