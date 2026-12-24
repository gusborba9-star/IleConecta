> **ADIADA (decisão do proprietário, 18/12/2026):** nenhuma rotina de limpeza será implementada ou aplicada até nova decisão específica. Exclusão permanente de histórico não está autorizada.

# Proposta — retenção do histórico do pg_cron (NÃO autorizada nesta etapa)

Separada da 0233 por ordem do proprietário (17/12/2026). Nada disso foi aplicado; a exclusão permanente de históricos não está autorizada.

## Problema
`cron.job_run_details` cresce ~3.600 linhas/dia (43 mil em 17/12, 12 MB, sem limite). A leitura leve de `health_cron()` (0233, hoje entregue pela 0241) já elimina o custo da leitura (a função lê só 24 h e consulta o histórico inteiro apenas das rotinas sem execução recente). A retenção seria só higiene de espaço.

## Risco encontrado na proposta ingênua (apagar tudo com mais de 7 dias)
`health_cron()` usa o histórico antigo para saber QUANDO uma rotina rodou pela última vez. Se o histórico de uma rotina parada há mais de 7 dias for apagado, `last_run` vira nulo e o alerta "a rotina parou de rodar" **some** (a regra só alerta quando há `last_run`). Provado em `supabase/verify/verify_0233.mjs`: a rotina parada há 8 dias perde o alerta com a limpeza ingênua.

## Alternativa segura (provada no mesmo teste, 29/29)
Apagar as execuções com mais de 7 dias **preservando a última execução de cada rotina**:
```sql
delete from cron.job_run_details d
 where d.start_time < now() - interval '7 days'
   and exists (select 1 from cron.job_run_details n where n.jobid = d.jobid and (n.start_time, n.runid) > (d.start_time, d.runid));
```
Resultado idêntico de `health_cron()` e dos mesmos códigos de alerta antes e depois (rotina parada há 3 dias, há 8 dias, nunca executada, com falha recente).
Cuidados antes de aprovar: (1) exportar o histórico atual (leitura) antes da primeira limpeza; (2) rodar uma vez manualmente e conferir `health_check()`; (3) só então agendar (`50 4 * * *`) e acrescentar a descrição em português em `src/lib/platformHealthCore.js` (o teste do repositório exige descrição para toda rotina nova).
Interface: os campos usados (`last_run`, `last_status`, contadores) não mudam de formato; a tela "Saúde da plataforma" e os alertas dependem só deles.

## Decisão pendente do proprietário
Autorizar (ou não) a limpeza com preservação da última execução. Até lá o histórico segue crescendo (~12 MB, sem impacto no plano Free).
