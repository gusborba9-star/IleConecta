# Paridade do ambiente local com o Supabase — o que é real e o que continua simulado (19/12/2026)

Regra do proprietário: as 232 migrations aplicarem sem erro **não** prova paridade com o Supabase. Esta página diz exatamente onde há prova e onde não há.

> **Atualização de 24/12/2026: resolvido pelo CI.** O workflow `validacao-integrada` (job `pilha`) sobe o Supabase REAL (GoTrue, PostgREST, Storage, pg_cron, Vault, Postgres 17) em Docker no GitHub e prova JWT, RLS, MFA, Storage, backup e restauração a cada PR. O banco hospedado foi comparado de novo: 3.069 objetos iguais aos do repositório até a 0230, 1 diferença textual já aceita. Continua sem prova: Realtime ao vivo, Edge Functions contra o PostgREST real e o Stripe real. O texto abaixo descreve o ambiente do executor.

## 1. Tentativa de obter PostgREST e GoTrue reais (sem contornar bloqueios)
| Via | Resultado (evidência desta sessão) |
|---|---|
| Binário do PostgREST nos releases do GitHub | Bloqueado pelo controle de segurança do ambiente em 19/12; **não repetido** |
| Compilar GoTrue (`supabase/auth`) | Exige módulos do `proxy.golang.org`: o host não resolve neste ambiente (DNS) |
| Compilar PostgREST (Haskell) | Exige Hackage/Stackage: fora da lista de hosts liberados |
| Pacote npm `postgrest` (terceiro, `seveibar/postgrest-node`) | Baixa o binário dos mesmos releases do GitHub no `postinstall`: seria o mesmo download por outro caminho; **não usado** |
| `apt`, PyPI | Sem pacote do PostgREST/GoTrue |
| Docker | CLI existe, sem daemon; registros bloqueados |
Conclusão: **não é possível, com segurança e dentro das regras, executar PostgREST/GoTrue reais aqui.** Para destravar sem contornar nada, o proprietário pode (a) liberar os hosts `github.com/PostgREST` (release) e `proxy.golang.org` para a sessão, ou (b) rodar a validação de paridade numa máquina própria com Docker (`supabase start`), usando as mesmas migrations e `scripts/local/rotina_completa.mjs`.

## 2. O que é real e o que é simulado
| Componente | Local | Prova de paridade |
|---|---|---|
| Postgres (versão 16 local × 17 hospedado), SQL das migrations, RLS, políticas, triggers, funções, ACL | **Real** | Fingerprint por objeto: 3.070 objetos idênticos ao hospedado (exceto 1 diferença textual aceita) |
| `pgcrypto`, `uuid-ossp`, `pg_trgm`, `btree_gist` | **Real** | idem |
| `pg_cron` | Stub que registra agenda/comando (`cronExtension`) | **Nova** comparação de rotinas (`comparar_cron.mjs`): 35/38 idênticas, 2 só no hospedado, 1 com agenda divergente — **antes** isso nunca era comparado |
| `pg_net` | Stub (registra requisição; respostas sintéticas) | Lógica da 0234 testada; comportamento real de fila/TTL só no primeiro ciclo hospedado |
| `supabase_vault` | Stub de tabela/visão | Só leitura de segredo por nome |
| Auth (GoTrue): login, JWT, refresh, e-mail, hooks | **Simulado** (`auth.uid()` lê `test.uid`; `auth.jwt()` devolve `{}`) | Nenhuma migration usa `auth.jwt()`/`request.jwt.*` (verificado: 0 ocorrências), então o risco de claims é baixo; o gancho `hook_before_user_created` (0199) é testado como função, **não** sob o GoTrue real |
| PostgREST: roteamento, `Prefer`, erros HTTP, `pgrst.*`, limite de linhas | **Simulado** (`restShim.mjs`) | Sem prova; coberto indiretamente no navegador contra produção só no pós-publicação |
| Storage, Realtime | **Simulado/ausente** | Sem prova |
| Edge Functions | **Real em Deno** (E2E de payments e assistant) | As demais 7 só têm testes unitários + checagem de tipos |
| Provedores externos (Stripe, LiveKit, OpenRouter, Resend, push) | **Simulados** | Dependem de validação externa (ver `PAINEL_LANCAMENTO.md`) |

## 3. O que isso significa para promoção
Qualquer migration promovida ao hospedado tem prova forte para **banco** e prova fraca para **API/Auth/Storage/Realtime**. Por isso o pacote de cada promoção traz smoke tests hospedados (ex.: `PACOTE_PROMOCAO_0234.md` §5) e reversão.
