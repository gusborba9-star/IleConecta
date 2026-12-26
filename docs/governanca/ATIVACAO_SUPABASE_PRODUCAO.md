# `SUPABASE_ACCESS_TOKEN` atrás de aprovação (`supabase-producao`) — 25/12/2026

**Estado: PREPARADO e TESTADO com GitHub e Supabase simulados. NÃO ATIVADO.** O Environment não existe, nenhum token foi criado ou cadastrado, e o secret atual não foi tocado.

## Hoje
| Workflow | Para quê | Histórico | Proteção |
|---|---|---|---|
| `deploy-functions.yml` | publicar Edge Functions | 99 execuções: 92 certas, 3 falhas, 4 canceladas; última em 25/11/2026 | só `main`; sem aprovação; instala dependências do npm no mesmo job |
| `enable-auth-hook.yml` | ligar o gancho de cadastro | 1 execução, certa, em 24/11/2026 | só `main`; sem aprovação |

O secret é do repositório: qualquer workflow que chegue à `main` consegue usá-lo.

## Por que um workflow novo, e não a edição dos atuais
Segundo a documentação do GitHub, rodar um workflow que cita um Environment inexistente **cria** esse Environment, **sem regra nenhuma**. Editar os atuais agora teria um de dois efeitos: publicar por um ambiente vazio, ou parar a publicação. Por isso `publicar-funcoes.yml` é separado: enquanto o Environment não existir e não estiver protegido, ele recusa; `deploy-functions.yml` e `enable-auth-hook.yml` seguem idênticos. **O merge, sozinho, não muda nada no que funciona hoje.**

## O que o fluxo novo faz
1. **Portão, sem token do Supabase:** confere pela API que o Environment existe, exige aprovação e aceita só a `main`; na dúvida, recusa. Em `publicar`, roda os testes.
2. **Sua aprovação**, no celular. Só então o token existe para o job.
3. **Conferência só de leitura:** o token lê as Edge Functions deste projeto e é barrado em chaves de API, segredos, Auth e banco. Token largo demais é recusado.
4. **Publicar:** anota a versão no ar, publica uma função e confere que a versão subiu, está ativa e continua sem verificação de JWT.

A ação padrão é `conferir`, que nunca publica.

## Sequência de ativação (cada 🔒 exige autorização)
| # | Quem | Passo | Se falhar |
|---|---|---|---|
| 1 🔒 | — | merge desta PR | fluxo atual intacto |
| 2 🔒 | você | GitHub → Settings → Environments → criar `supabase-producao`: você em *Required reviewers*; *Prevent self-review* desligado (você dispara e aprova); *Allow administrators to bypass* desligado; *Deployment branches* → *Selected branches* → `main` | o portão diz o que falta |
| 3 🔒 | você | Supabase → Access Tokens: token **novo**, só este projeto, só *Edge Functions: leitura e escrita*, com validade | — |
| 4 🔒 | você | cadastrar como `SUPABASE_ACCESS_TOKEN` **no Environment** | ver observação |
| 5 🔒 | você | Actions → *Publicar Edge Function (ambiente protegido)* → `conferir` → aprovar | nada publicado; o fluxo atual ainda serve |
| 6 🔒 | Claude | primeira publicação real, na etapa P7, começando por `purge-files` | voltar ao fluxo atual |
| 7 🔒 | você | apagar o secret **do repositório** | o fluxo antigo para; o novo continua |
| 8 🔒 | você | revogar o token antigo no Supabase, depois de conferir que nada mais o usa | — |
| 9 🔒 | Claude | PR que retira `deploy-functions.yml` | — |

**Observação do passo 4:** o secret do Environment vence o do repositório de mesmo nome. Se o do Environment faltar, o GitHub entrega o antigo; o passo 5 o recusa por ser largo demais.
**Interrupção:** nenhuma até o passo 7. Site, banco e funções no ar não usam este token; só a publicação depende dele.
**Até o passo 7 a proteção não está completa:** o caminho antigo, sem aprovação, continua existindo.

## `enable-auth-hook.yml`: análise (não removido)
- **Finalidade:** ligar na autenticação do Supabase o gancho "antes de criar usuário", que aplica o limite de cadastros por rede (migration 0199). Só mexe em dois campos.
- **Uso:** uma vez, em 24/11/2026; conferiu a configuração na hora. O ROADMAP registra um cadastro real passando pelo gancho no mesmo dia.
- **Conferido em 25/12/2026, só leitura:** a função existe, o serviço de Auth pode executá-la, visitante e usuário logado não. O último cadastro é de 24/11. **Não conferido:** se a configuração continua ligada; lê-la exige o token.
- **Dependências:** `tests/workflow-gancho-cadastro.test.mjs` lê o arquivo; o ROADMAP o cita. Nenhum outro workflow, função ou tela depende dele.
- **Se for aposentado:** o gancho **continua ligado**, porque a configuração mora no Supabase. Perde-se o botão de religar; a alternativa é o painel do Supabase (Authentication → Hooks). Em restauração para um projeto novo ele já não serve como está: o projeto é fixo no arquivo.
- **Se for mantido:** precisa de permissão de escrita na configuração do Auth, que inclui provedores, SMTP e MFA. Com o token mínimo e o secret antigo apagado, ele para de funcionar.
- **Recomendação:** aposentar depois do passo 7, em PR própria, antes conferindo no painel que o gancho está ligado. Decisão do proprietário.

## O que só a ativação prova
1. A resposta real da API para um Environment protegido, inclusive se ela informa o desvio por administrador. Se não informar, vale a sua conferência na tela.
2. Que o CLI 2.122.1 publica com token limitado a Edge Functions. Se exigir mais, o erro diz qual permissão falta, e a lista é revista com você.
3. Que os endereços vedados respondem 403 a esse token.
