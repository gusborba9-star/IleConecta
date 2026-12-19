# Auditoria de segurança — 19/12/2026 (banco local reconstruído + funções de borda)

Escopo: continuação de `CLASSIFICACAO_AVISOS_SUPABASE_2026-12-17.md` (não repetida). Nada hospedado foi alterado. Método: reconstruir o banco com as 233 migrations (privilégios padrão do Supabase) e consultar o catálogo; ler individualmente cada função fora do padrão.

## 1. Resultado de `scripts/seguranca/auditoria_banco.mjs` (agora parte da rotina completa)
| Verificação | Resultado |
|---|---|
| Tabelas do schema `public` sem RLS | **0** |
| `anon` com INSERT/UPDATE/DELETE/TRUNCATE em tabela | **0** |
| Funções SECURITY DEFINER sem `search_path` fixo | **0** |
| Funções executáveis por `anon` fora da lista aceita | **0** (22 aceitas, todas lidas) |
| Políticas de escrita alcançáveis sem login sem checagem de titularidade | **0** (a `event_secrets_owner` é de papel `public`, mas exige `is_house_owner`, que é falso sem login) |
| Políticas de escrita sempre verdadeiras | **0** |
| Views acessíveis sem `security_invoker` | **0** |
| SECURITY DEFINER executáveis por logado sem guarda reconhecível | 26, **todas lidas** (seção 2); novas funções nessa categoria passam a reprovar a rotina até revisão |

## 2. Funções lidas individualmente
- **Chamáveis sem login (6 além das 18 de 17/12):** `house_calendar` (DEFINER; respeita `calendar_enabled`, `house_visible_to_me` e `vis_public`/seguidor), `moment_like_text`, `split_gross_cents`, `stage_amount_cents` (puras), `post_comment_counts` (invoker: a RLS de comentários vale), `track_house_signal` (DEFINER; sem login exige id de cliente de 12–64 caracteres, no máximo 20 mil chaves/casa/dia e n<20 por chave: contador, sem dado privado — mesma classe de `track_campaign`, item B: limitar taxa).
- **Logado sem guarda direta:** `admin_*` (guardadas por `is_admin()`), `delete_event_record` (`is_event_owner`), `record_file_visible` (`event_records_access`), `service_for_chat` (`service_purchasable`), `house_write_locked`/`house_seat_allowance` (devolvem plano/assentos de qualquer casa, dado que a tabela `houses`, de leitura pública, já expõe), `house_accepted_terms` (booleano por id de dono), `assistant_avatar_path`, `review_summary` e as de configuração. Nenhuma devolve dado privado de terceiros.

## 3. Vulnerabilidade encontrada e corrigida no código (funções de borda)
`push-notify`, `purge-files` e `support-admin` comparavam o segredo da rotina com `!==` (não constante). Corrigido com `safeEqual` em tempo constante (segredo vazio nunca autentica), testes `tests/secret-compare.test.mjs`, tipos checados no Deno (`purge-files` e `support-admin` ok; `push-notify` não resolve `web-push` neste ambiente por falta do pacote, igual antes). `payments`, `platform-billing`, `account-recovery` e `video` já validam o segredo por RPC no banco ou em tempo constante. **Entra em produção só quando as funções forem publicadas (autorização específica).** Risco prático anterior: baixo (ataque de tempo pela rede em segredo longo), classe B de endurecimento.

## 4. Não encontrado / fora de alcance local
- Isolamento entre organizações, recuperação de conta, webhooks de pagamento e sessões: cobertos por verificações já existentes (`verify_security_0123_0126`, `race_convite_equipe`, `probe_rls_equipe_reservas`, E2E de payments no Deno, 162/162); nenhuma regressão.
- Auth real (GoTrue), expiração/rotação de sessão, limites de e-mail do provedor e CORS efetivo do gateway dependem do ambiente hospedado ou de GoTrue real (ver `PARIDADE_LOCAL_SUPABASE.md`).
- Itens B abertos: higiene de EXECUTE nas 13 funções de gatilho; limite de taxa em `track_campaign`, `referral_lookup` e `track_house_signal`; 9 avisos de lint de fast-refresh (sem risco).
