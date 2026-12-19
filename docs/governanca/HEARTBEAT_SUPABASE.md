# Auditoria das rotinas agendadas e heartbeat externo do Supabase

Data: 19/12/2026. Autorização do proprietário: 19/12/2026 15:32 (implementar o heartbeat e registrar a auditoria; sem alteração hospedada).

## 1. Conclusão objetiva
**Sem evidência para garantir.** As 38 rotinas executam de verdade no Postgres hospedado e geram consultas e requisições reais, mas a Supabase **não documenta** que execuções internas do `pg_cron` contam como "atividade de banco do usuário" para evitar a pausa do plano Free. O heartbeat abaixo é uma **camada preventiva adicional**, não uma garantia absoluta contra pausas.

## 2. As 38 rotinas (`cron.job`, todas ativas, 0 falhas na janela)
| Classe | Qtde | Rotinas / frequência |
|---|---|---|
| Só SQL (rodam dentro do banco) | 32 | por minuto: `handoff-remind`, `expire-stale-holds`, `video-lembrete`; a cada 15 min: `promotions-tick`, `video-close-stale`; a cada 10 min: `health-check`; de hora em hora (5); as demais diárias |
| Chamam função de borda por `net.http_post` | 6 | `refund-sweep` (id 1, */10 → `payments`), `purge-expired-files` (4, diária → `purge-files`), `run-account-deletions` (12, hora → `support-admin`), `platform-billing-sweep` (15, diária → `platform-billing`), `recovery-queue` (34, */5 → `account-recovery`), `video-sweep` (39, */5 → `video`) |

Nenhuma é "só cadastrada": todas têm execuções registradas. Nenhuma foi alterada.

## 3. Dados de execução disponíveis (somente leitura, 12/12 a 19/12/2026)
- 41.990 execuções, 0 falhas; ~5.300 a 5.520 por dia.
- Desde o reset de estatísticas (02/10): 4,93 milhões de transações, ~309 mil escritas, ~11 mil escritas em tabelas `public`.
- Histórico disponível: **~8 dias** (`purge-system-events` apaga `cron.job_run_details` com mais de 7 dias; logs de API cobrem 24 h). Não há como provar 14 dias.

## 4. Atividade observada na API REST (últimas 24 h)
- ~107 requisições/hora no gateway, regulares (106–120), todas 200, em `/rest/v1/rpc/...` (`ann_due_mails`, `recovery_due_mails`, `video_cron_ok`, `video_rooms_to_close`, `sec_due_events`, `payments_missing_*`…). Originam das funções de borda chamadas pelas rotinas.
- 744 invocações de funções de borda, todas 200.
- O projeto existe desde 22/10 e nunca foi pausado, mas atividade do proprietário, do assistente e do painel se confunde com a das rotinas; não é possível isolar o efeito das rotinas.

## 5. Por que não é garantia
- Documentação oficial (pausa de projetos Free): pausa após 1 semana de pouca "atividade de banco do usuário"; a FAQ cita abrir o painel ou enviar requisições reais do app e diz que "alguns pedidos por dia costumam bastar, mas não é garantia". `pg_cron` não é mencionado.
- Logo: as rotinas **podem** rodar normalmente e o projeto ainda ser classificado como inativo.

## 6. Heartbeat externo
**Finalidade:** gerar, uma vez por dia, uma leitura REST real, vinda de fora da plataforma, no mesmo caminho que um usuário do site usa; e **avisar** se o projeto estiver pausado ou a API indisponível.

**Funcionamento** (`.github/workflows/supabase-heartbeat.yml` + `scripts/heartbeat/heartbeat.mjs`):
- Agenda diária 06:17 UTC (03:17 em Brasília; fora de :00/:30) e disparo manual (`workflow_dispatch`).
- `GET /rest/v1/platform_settings?select=key&key=eq.features&limit=1`, política pública `settings_read` já existente (a linha `features` não é a de `video`). Lê só o nome de uma chave.
- Cabeçalhos: somente `apikey: <sb_publishable_…>`. A chave publishable **não é JWT**: enviá-la também em `Authorization: Bearer` causa `Invalid JWT` (documentação de migração de chaves). Por isso o script não envia `Authorization`, e um teste garante isso.
- Valida HTTP 200 e corpo: exatamente 1 linha com `key = "features"`.
- Timeout de 15 s por tentativa; até 3 tentativas com espera crescente (5 s, 10 s) **somente** para falha transitória (rede, timeout, 5xx, 408, 429); 401/404/corpo inválido falham de imediato.
- Falha → job vermelho → o GitHub notifica por e-mail os responsáveis pelo repositório que tenham notificações de Actions ativas. Código de saída: 1 falha, 2 configuração inválida.
- Logs mostram só status, tempo e motivo; a chave é mascarada (`::add-mask::`) e nunca é impressa.
- O script recusa qualquer chave que não seja `sb_publishable_…` (service_role, secret e JWT são rejeitados) e qualquer URL fora de `https://<ref>.supabase.co`.

**Segurança e isolamento:** sem migrations, tabelas, funções ou permissões; sem `service_role`; sem segredo do repositório (a URL e a chave publishable são públicas, já estão no bundle do site); sem alteração de configuração hospedada; sem gatilho de `pull_request` (código de PR não executa aqui); `permissions: {}`; checkout sem credenciais e restrito a `scripts/heartbeat`; sem dependências novas. Independente do site e das funções de borda.

## 7. Limitações
- **GitHub Actions desativa workflows agendados em repositório público após 60 dias sem atividade** no repositório. O repositório recebe commits com frequência; ainda assim, conferir a aba Actions mensalmente.
- Agendamentos podem atrasar ou, raramente, ser descartados em horários de pico; por isso o horário não é redondo.
- Se o repositório for privado, os minutos gratuitos do plano contam (uso estimado: ~10 s/dia).
- A leitura pelo heartbeat **não foi provada** como suficiente para impedir a pausa (ver seção 5).
- A chave publishable pode ser rotacionada no painel da Supabase; se isso ocorrer, o heartbeat falha com 401 e a chave do workflow deve ser atualizada.

## 8. Como verificar e recuperar
**Verificar:** GitHub → Actions → "Supabase heartbeat" (última execução verde e data). Teste manual: "Run workflow". Mensalmente confirmar que o workflow não foi desativado.

**Se falhar:**
- `HTTP 401/403`: chave rotacionada ou desativada. Painel Supabase → Settings → API Keys; atualizar a chave publishable no workflow (e na Vercel, se também foi rotacionada).
- `HTTP 404`/corpo inválido: a linha `features` de `platform_settings` mudou ou a política de leitura pública foi alterada; revisar antes de mexer no heartbeat.
- `HTTP 5xx`/timeout/rede persistente: abrir o painel da Supabase.
- Projeto **pausado**: painel Supabase → projeto IleConecta → **Restore project** (disponível enquanto a janela de restauração do plano Free vale; após esse prazo só é possível baixar os dados). Após restaurar: conferir `/rest/v1/` com a chave publishable, a saúde das 38 rotinas (`cron.job_run_details`), as 8 funções de borda e fazer um login de teste. Registrar o incidente em `PLANO_DE_REVERSAO_E_INCIDENTES.md`. Restaurar é operação de produção: exige decisão do proprietário.

## 9. Pendência independente: timeouts do `pg_net` (não tratada aqui)
**Fato (19/12, 13:00–18:35 UTC):** `net._http_response` retém 186 respostas (TTL 6 h); 32 com `timed_out` ("Timeout of 5000 ms reached"), 154 com 200. Fila `net.http_request_queue` vazia.

**Causa provável (evidência):**
- Os 6 `net.http_post` das rotinas **não definem `timeout_milliseconds`**; vale o padrão de 5000 ms do `pg_net`.
- As funções chamadas pelas rotinas têm tempo próximo desse limite (execução nas últimas 24 h): `payments` média 4.362 ms (30 de 143 acima de 5 s), `account-recovery` 3.775 ms (34 de 287), `video` 3.556 ms (23 de 288), `support-admin` 3.909 ms (2 de 24). Máximos 5,8 a 7,7 s.
- Concentração nos instantes em que várias rotinas disparam juntas: minuto :30 → 12 de 18 respostas expiram, :00 → 10 de 18, :15 → 5 de 12, :20 → 4 de 24; minutos :05/:25/:35/:40/:45/:50/:55 → 0 timeouts. Indício de contenção/partida a frio quando 3 funções são chamadas ao mesmo tempo.
- DNS não é o gargalo (2 a 25 ms nos registros).

**Impacto:** o `pg_net` é "dispara e esquece": a função **continua e conclui**; os logs de função mostram 200 em todas as invocações. Perde-se apenas o registro da resposta no banco (diagnóstico). Nenhuma rotina decide com base em `_http_response` (não há uso no código das migrations). **Não afeta a atividade para a pausa.** Risco indireto: tempo de função acima de 5 s indica folga curta; uma função mais lenta (ex.: lote grande de reembolsos) cresce em tempo, não em falha visível.

**Relação com as funções de borda:** direta, via o tempo de resposta delas; as funções não falham.

**Atualização (19/12/2026 17:xx): solução preparada em `PACOTE_PROMOCAO_0234.md` (migration 0234, só versionada).** Opções consideradas:

**Opções (a escolhida foi a combinação a+b+rastreio; nada aplicado, exige migration/rollout autorizados):** (a) definir `timeout_milliseconds` maior (ex.: 30000) nos 6 `net.http_post`; (b) escalonar minutos de disparo para evitar coincidências; (c) reduzir o tempo das funções (cache do cliente, partida a frio). Recomendação: (a) + (b), medindo antes/depois. Fora do escopo do heartbeat; item aberto no Roadmap.
