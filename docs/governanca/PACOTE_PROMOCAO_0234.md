# Pacote de promoção — migrations 0234 + 0235 (rotinas de funções de borda robustas e sem efeito duplicado)

Estado: **preparado, NÃO aplicado**. Aplicação no Supabase hospedado exige autorização específica do proprietário (ordem de 17/12/2026, item 10). Modelo: `PACOTE_PROMOCAO_MODELO.md`.

> **Atualização 19/12/2026 (auditoria de idempotência, ordem do proprietário):** a 0234 só deve ir **junto da 0235** (`supabase/migrations/0235_rotinas_sem_efeito_duplicado.sql`, sha256 `1e9ee41d2d66b95e…` (corrigido em 20/12/2026; os hashes vigentes ficam em `PLANO_PROMOCAO_UNICO_0231_0237.md` §1, conferidos por teste) — hash completo conferido na hora da aplicação; reversão `supabase/rollback/0235_rollback.sql`). A auditoria das 6 rotinas achou 2 brechas reais e 1 risco de cobrança em dobro, corrigidos localmente (`AUDITORIA_IDEMPOTENCIA_ROTINAS.md`). Funções a publicar junto (com autorização): `account-recovery`, `platform-billing`, `purge-files`. Prova: `tests/idempotencia-rotinas.test.mjs` 37/37 e `verify_idempotencia_rotinas.mjs` 52/52.

## 1. Origem
- Branch/PR: `fase6-conclusao` (SHA final registrado no PR). Linha do Roadmap: 167.
- `supabase/migrations/0234_rotinas_de_funcoes_robustas.sql` sha256 `1e1cddc11af2c21a98c9cd6113a7ea56bc6fd5ceb967877fe188ce62aaa4ab02`
- `supabase/rollback/0234_rollback.sql` sha256 `a1db419e40ef9cdb774c15e32245d6b57c2c065463378407d7adac8cbf941def` (gerado do export somente leitura de `cron.job` de 19/12/2026; restaura as 8 definições hospedadas exatas)
- Funções de borda: **nenhuma publicação necessária** (as 6 chamadas continuam as mesmas, mesmos cabeçalhos e corpos).

## 2. O que muda no hospedado
| Objeto | Mudança |
|---|---|
| Tabelas novas (RLS ligado, sem acesso de anon/authenticated) | `cron_edge_calls` (6 linhas), `cron_edge_state` (6), `cron_edge_anomalies` (só falhas, teto ~500) |
| Funções novas (SECURITY DEFINER, search_path fixo) | `cron_call_edge(text)` e `cron_edge_reconcile()` (sem EXECUTE para ninguém do app; rodam pelo agendador), `admin_cron_edge_status()` (só o dono) |
| `cron.job` | 8 rotinas reagendadas por nome (pg_cron atualiza no lugar, mantém `jobid`): refund-sweep `6-59/10`, recovery-queue `2-59/5`, video-sweep `4-59/5`, run-account-deletions `13 * * * *`, promotions-tick `8-59/15`, health-check `1-59/10`; purge-expired-files e platform-billing-sweep mantêm o horário e passam a usar `cron_call_edge` |
| Dados de produto | nenhum |
Frequência por dia preservada em todas (144, 288, 288, 24, 1, 1 chamadas; 96 e 144 nas SQL).

## 3. Por que (evidência)
32 de 186 respostas do `pg_net` expiraram em 5 s (padrão); funções levam 3,5–4,4 s em média (máx. 7,7 s); concentração em :00/:30 (12/18 e 10/18) onde as rotinas coincidem. E o `pg_cron` registra "succeeded" ao enfileirar: uma função que falha (401/500/timeout) era invisível. Detalhes em `HEARTBEAT_SUPABASE.md` §9.

## 4. Antes de aplicar (checklist do proprietário/executor)
1. Autorização específica registrada (migration 0234 + as 8 rotinas).
2. Export de segurança (schema `public`; `house_referrals`, `house_rewards`, `houses`, `profiles`) feito pelo proprietário, como já exigido. Esta migration não toca essas tabelas.
3. Nivelamento: `comparar_cron.mjs` contra novo export de `cron.job` (esperado: diferenças só nas 8 rotinas acima) e fingerprint do schema `public` (esperado: só os objetos novos).
4. Janela de baixo tráfego (a migration não bloqueia; o reagendamento vale na próxima execução do agendador).
5. Segredos do cofre existentes: `cron_secret`, `push_webhook_secret`, `platform_billing_cron_secret`, `recovery_cron_secret`, `video_cron_secret` (conferir só os nomes em `vault.decrypted_secrets`, nunca os valores).

## 5. Aplicação e prova (somente depois de autorizado)
- Aplicar a migration como um único passo (é idempotente). Conferir: 3 tabelas, 3 funções, 8 rotinas com o comando/agenda novos, 38 rotinas ativas.
- Smoke (15 min depois): `select * from cron_edge_state` → 6 linhas com `last_outcome = 'ok'`; `admin_cron_edge_status()` como dono; `cron_edge_anomalies` vazia ou só falhas reais; `net._http_response` sem `timed_out` nas 6 (limite agora 30 s); logs de função sem aumento de 4xx/5xx; `cron.job_run_details` das 8 sem falha.
- Observar 24 h: nenhuma rotina duplicada ou parada (contagem de execuções por dia igual à tabela da seção 2).

## 6. Reversão
Executar `supabase/rollback/0234_rollback.sql` (repetível): restaura as 8 rotinas à definição hospedada de 19/12/2026 e remove tabelas/funções novas. Efeito: volta ao comportamento atual (timeout de 5 s, sem rastreio). Nenhum dado de produto é afetado.

## 7. Validação local já feita
`verify_0234.mjs` 50/50 (aplicação dupla, equivalência de comandos, 1 chamada por minuto no dia inteiro, timeout 30 s, ok/timeout/401/500/rede/sem resposta, contador e recuperação, rotina diária reconciliada por outra, falha de envio não derruba, teto de anomalias, ACLs de anon/authenticated, painel só do dono sem segredos, `admin_run_routine` do painel continua funcionando, reversão repetível, reaplicação). `comparar_cron.mjs`: com a 0234 o repositório reconstrói as 38 rotinas (hoje 2 só existem no hospedado).
## 8. Limites conhecidos
- O comportamento do `pg_net` real (fila, `net._http_response`, TTL de 6 h) é simulado localmente; o primeiro ciclo hospedado é a prova final (seção 5).
- Sem alerta automático por e-mail: o estado fica em `admin_cron_edge_status()`. Ligar isso ao painel de saúde exigiria alterar `health_check` (a 0233 também mexe nela); fica como item B (a 0241 já redefine `health_cron`; a 0233 foi substituída e não será aplicada).
- O comportamento a longo prazo da fila do `pg_net` sob carga (muitos pendentes) não é medido localmente.
