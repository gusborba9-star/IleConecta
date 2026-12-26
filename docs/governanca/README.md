# Governança documental — Ilê Conecta

Este diretório contém a documentação de autoridade do produto e suas regras subordinadas. Os documentos aqui armazenados são referências de produto, engenharia e operação; não são páginas do aplicativo.

## Estrutura oficial

- `../BLUEPRINT_DEFINITIVO.md`: autoridade central do produto.
- `ROADMAP.md`: sequência de trabalho, dependências, prioridades e critérios de saída.
- `FECHAMENTO_TECNICO_2026-12-24.md`: **estado do fechamento, roteiro único de promoção e critério de lançamento** (começar por aqui para operar).
- `LANCAMENTO.md`: o que está pronto, o que falta, cronograma e critérios de abertura (comece por aqui).
- `PAINEL_LANCAMENTO.md`: estado vigente por camada; `historico/` guarda painéis antigos.
- `PROTOCOLO_EXECUCAO_AUDITORIA.md`: regras para ordens, execução, evidências e validação.
- `REGRAS_DE_TRABALHO_DO_EXECUTOR.md`: padrão obrigatório de confronto da própria criação (fragilidades e vulnerabilidades), melhorias e validação antes de merge/push.
- `MAPA_TECNICO.md`: mapa do sistema (infraestrutura, código, banco, funções, como mudar, testar e diagnosticar); começar por aqui numa conversa nova.
- `MATRIZ_DE_COERENCIA_2026-11-24.md`: auditoria de coerência (documentos × código × banco), decisões e pendências; hierarquia de autoridade e vocabulário de estados.
- `PLANO_DE_REVERSAO_E_INCIDENTES.md`: reversão por camada e resposta a incidentes.
- `MATRIZ_CAPACIDADES_PERMISSOES.md`: modelo de capacidades, planos, configurações e autorizações.
- `../comercial/REGRAS_FINANCEIRAS.md`: preços e regras financeiras aprovadas, além de pendências.
- `../legal/README.md`: localização e política de exposição dos documentos jurídicos.

## Hierarquia

**BLUEPRINT → ROADMAP → EXECUÇÕES → CÓDIGO**

Documentos subordinados detalham o Blueprint, mas não podem alterá-lo. Divergências encontradas no código devem ser registradas e avaliadas; não autorizam correção unilateral.

## Regra de localização e exposição

Documentação normativa, jurídica, operacional, comercial e interna permanece em `docs/`, organizada por assunto. Não copiar seu conteúdo para telas, menus, subtelas, dashboards, onboarding ou áreas de configuração do aplicativo.

A única interação normativa obrigatória exposta ao usuário final é o aceite dos Termos de Uso após autenticação, conforme `../legal/README.md`. O texto integral deve permanecer em documento jurídico próprio, fora da navegação ordinária.

## Status e evidências

Todo item de implementação deve ser classificado como: confirmado em código, testado, validado integrado, declarado pelo proprietário, parcial, não verificado, lacuna ou decisão pendente. Existência de arquivo, rota ou migration não prova funcionamento em produção.

## Alterações

Alterações documentais devem ser específicas, rastreáveis e coerentes com a autoridade superior. Não criar versões sucessivas sem mudança material. Este diretório não autoriza implementação, migrations, merge, deploy, cobrança real ou alteração de produção.
