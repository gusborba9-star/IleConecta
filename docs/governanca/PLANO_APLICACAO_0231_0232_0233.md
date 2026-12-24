# Plano de aplicação no banco hospedado — migrations 0231, 0232 e 0233

**SUPERADO (23/12/2026):** a 0233 foi substituída pela 0241 e **nunca será aplicada no hospedado** (`PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §3.2a). Aplicar só 0231 e 0232 deste pacote; **não** aplicar a 0233 e **não** rodar `0233_rollback.sql`.

Status: **NÃO executar** (em 18/12/2026 o proprietário confirmou: 0231/0232/0233 só versionadas; 0233 além disso bloqueada até decisão sobre retenção) sem confirmação específica do proprietário. Preparado em 17/12/2026.

## 1. Pré-requisitos
- PR #410 integrado e SHA final registrado aqui: `SHA = 025fe9fa492a5eee16ef75b76623e2c36c34a82d` (squash da #410; main atual após #411: `bc7eaba0e04ce52320c723be5b53e63b1c9514db`, árvore idêntica ao head validado `9664d4b`); CI do SHA final 100% verde.
- Deploy de produção da Vercel decidido (o merge na main publica sozinho; ver nota no PR).
- ~~0233 só depois de a retenção estar resolvida~~ → **não se aplica mais: a 0233 foi substituída pela 0241 e não é aplicada.**

## 2. Backup / exportação de segurança
As três migrations só **substituem funções** (sem mudar tabelas nem dados). Segurança:
1. Definições anteriores guardadas em `supabase/rollback/*.sql` (lidas do banco hospedado em 17/12/2026, md5 conferidos):
   `house_is_hidden` b4753f5b…, `referral_on_first_login` 85bfddb9…, `health_cron` 2cf9ecb5…. Aplicadas num banco local, reproduzem exatamente esses md5.
2. Estado dos agendamentos afetados (somente leitura): `health-check` `*/10 * * * *` ativo; gatilhos `on_auth_user_zreferral` e `on_auth_user_zreferral_login` ativos em `auth.users`; `house_referrals`=0 linhas, `house_rewards`=0 linhas; configuração da indicação `monthly_cap=3, reward_days=7, referred_days=0`, recurso `on`.
3. Exportação de dados (pedido de segurança adicional): exportar do painel do Supabase (Database → Backups/Exportar, ou `pg_dump` pelo proprietário) o esquema `public` e as tabelas `house_referrals`, `house_rewards`, `houses`, `profiles`. O Free não tem backup gerenciado; esta exportação é feita pelo proprietário e confirmada antes da execução.

## 3. Sequência exata (uma por vez, cada uma inteira e sozinha, na ordem)
1. `0231_casa_excluida_some_da_rede.sql` → verificar (item 4a).
2. `0232_indicacao_limite_mensal_sem_corrida.sql` → verificar (4b).
3. ~~`0233_saude_cron_leve.sql`~~ → **NÃO aplicar** (substituída pela 0241; aplicá-la depois da 0241 seria regressão).

## 4. Verificações posteriores (somente leitura)
a) `select md5(pg_get_functiondef('public.house_is_hidden(uuid)'::regprocedure))` diferente de b4753f5b…; `has_function_privilege` anon/authenticated = falso, service_role = verdadeiro; a casa "Casa encerrada" continua oculta; casas vivas continuam visíveis (`select count(*) from houses where not house_is_hidden(id)` = 3).
b) corpo contém `pg_advisory_xact_lock`; gatilho `on_auth_user_zreferral_login` ativo; sem EXECUTE para anon/authenticated; `referral_settings()` inalterado.
c) `select public.health_cron()` devolve as 38 rotinas com os mesmos nomes e agendamentos; `select public.health_check()` roda sem erro; tempo da chamada menor que o anterior (~1,8 s); `health_alerts` sem códigos novos inesperados.
d) `pg_stat_statements`/logs: sem erros novos em `postgres_logs`.

## 5. Reversão
Executar o arquivo correspondente de `supabase/rollback/` (inverso: 0232, 0231; a 0233 nunca foi aplicada, não há o que reverter). Cada um recria a definição anterior; privilégios e dados não mudam. Testado: aplicar 0231–0233 e reverter reproduz os três md5 do banco hospedado.

## 6. Riscos residuais
- 0231: nenhum efeito imediato; muda comportamento só para casa de conta excluída fora do estado de cobrança.
- 0232: gatilho de login passa a tentar de novo indicações pendentes com erro; custo de um `select` por login (chave única).
- 0233: não aplicada. A leitura leve de `health_cron()` chega com a 0241; o histórico do cron continua crescendo até a proposta de retenção (separada, adiada) ser decidida.
- Em qualquer caso: aplicação em horário de baixo uso e conferência dos logs logo depois.
