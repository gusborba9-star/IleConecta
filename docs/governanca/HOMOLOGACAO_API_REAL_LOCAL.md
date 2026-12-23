# Homologação da API real (PostgREST + GoTrue) em máquina com Docker — preparação (20/12/2026)

Por quê: o ambiente deste executor roda PostgreSQL real, mas **não** PostgREST nem GoTrue (hosts bloqueados; `PARIDADE_LOCAL_SUPABASE.md`). Logo, JWT real, papéis `anon`/`authenticated` via API e a RLS vista pelo PostgREST **não** foram homologados. Isto **não** foi simulado como feito.
**Status: preparado; NÃO executado** (precisa de Docker na máquina do proprietário ou liberação dos hosts). Nenhum projeto Supabase novo é criado: tudo é local.

## Procedimento (na máquina com Docker e a CLI do Supabase)
1. `supabase init` (cria `supabase/config.toml` **só localmente**; não commitar sem decisão) e `supabase start`.
2. `supabase db reset` — aplica `supabase/migrations/*.sql` (0001–0237) sobre um Postgres do Supabase com as extensões reais (`pg_cron`, `pg_net`, `vault`). Qualquer erro aqui é achado novo (o executor simulado ignora a 0068 e usa stubs).
3. `supabase status` e copiar a URL local e a chave **anon** (nunca a de produção).
4. `SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<anon local> node scripts/homologacao/smoke_api_real.mjs`.
5. Esperado: 10/10. A URL só é aceita se for `127.0.0.1`/`localhost` (trava no script, testada).
6. Opcional (depois do Docker): rodar `node supabase/verify/verify_cadeia_0231_0237.mjs` apontando para esse Postgres não é necessário; basta `supabase db reset` limpo.

## O que o fumaça cobre e o que não cobre
Cobre: JWT anon e de usuário reais; `platform_settings` sem a chave `video` para visitante e usuário comum; `payments` vazio para quem não comprou; criação de evento negada a visitante e a usuário sem casa; `member_owns_due` negado a visitante e `false` para mensalidade inexistente (após a 0237).
Não cobre: fluxos com dados (dono de casa, equipe, membro com mensalidade, admin) — exigem fixtures e JWT desses papéis; é a próxima camada, a escrever quando a stack local estiver de pé. Também não cobre Realtime, Storage nem Edge Functions.
**Limite do autoteste:** `--selftest` usa um servidor FALSO só para provar a lógica do script (10/10); **não** prova nada sobre a API real.
