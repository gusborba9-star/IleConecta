# Nivelamento contínuo GitHub × Vercel × Supabase

Diretriz do proprietário (18/12/2026): a stack é um sistema integrado; o repositório não pode andar muito à frente do banco, a Vercel não pode publicar versão incompatível com o backend e o Supabase não pode acumular divergência sem rastreio. **Sincronização nunca é declarada por contagem de migrations ou de versões**: compara-se o estado efetivo de cada objeto.

## Como se mede (reproduzível, somente leitura)
| Camada | Instrumento | O que compara |
|---|---|---|
| Banco | `supabase/verify/fingerprint.sql` rodado no hospedado **e** no Postgres local com as migrations do repositório (`supabase/verify/pgbase.mjs`, privilégios padrão do Supabase) | 3.070 objetos do schema `public` por hash: tabelas (colunas, tipos, defaults, RLS), funções (corpo), permissões de função e de tabela, políticas, gatilhos, índices, restrições, visões |
| Funções de borda | `get_edge_function` × `supabase/functions/<slug>/` | cada arquivo, normalizado |
| Vercel | `list_deployments` (SHA do deploy de produção × SHA da main) e `filter_project_envs` (nomes, alvos, host) | SHA publicado, estado, variáveis por alvo |
| GitHub | main, PRs abertos, migrations versionadas | o que existe só em código |
| Rotinas (`pg_cron`) | `node scripts/nivelamento/comparar_cron.mjs <export de cron.job>`: reconstrói o banco com `cronExtension` e compara nome, agenda e comando normalizado | as 38 rotinas (o fingerprint de `public` não as cobria) |
Comando: `node scripts/nivelamento/comparar.mjs banco <fingerprint_hospedado.json>` e `... funcao <slug> <json>`; núcleo puro testado em `tests/nivelamento-core.test.mjs`. Divergências aceitas (com justificativa) ficam em `supabase/verify/nivelamento_aceitas.json`. Comentários `--` e indentação são normalizados porque o hospedado não guarda os comentários do editor.
Rotina: rodar a cada integração na main, antes e depois de qualquer aplicação no banco ou publicação de função, e no relatório. Reaproveita-se a evidência enquanto nada mudou (a main ou o hospedado).

## Matriz
A matriz vigente é uma só: `MATRIZ_NIVELAMENTO.md`. A de 18/12/2026, que ficava aqui, está no histórico do Git.

## Regra de integração para frente
1. Nenhuma migration entra na main sem verificação local, dossiê/rollback e entrada na matriz como "apenas versionado".
2. Merge com função de borda alterada abre item "versionado, não publicado" aqui, com plano de publicação e reversão.
3. Quando o item é aplicado/publicado, repete-se só a comparação do objeto afetado e atualiza-se a linha.
4. Ao ficar mais de uma semana "apenas versionado", o item sobe para o relatório como risco de reconciliação.
