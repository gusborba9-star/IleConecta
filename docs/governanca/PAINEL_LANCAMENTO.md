# Painel de lançamento — estado vigente em 02/01/2027

Estados: **testado** = provado localmente ou no CI · **pilha real** = provado no Supabase real local (CI) · **simulado** = o fornecedor externo é de mentira · **pendente** = depende de autorização, credencial ou serviço externo · **no ar** = em produção. Divergências, uma a uma: `MATRIZ_NIVELAMENTO.md`. P2 e P3 pelo celular: `ROTEIRO_P2_P3_CELULAR.md`. Roteiro e detalhe: `FECHAMENTO_TECNICO_2026-12-24.md`. Histórico: `historico/PAINEL_LANCAMENTO_ATE_2026-12-23.md`.

| Camada | Estado | Evidência |
|---|---|---|
| Produto, ponta a ponta | **testado**: 76 jornadas e as telas no navegador, com login, API, banco e 10 funções reais; também com o banco e as funções de cada intervalo entre janelas · fornecedores externos **simulados** | `tests/jornadas/`; `LANCAMENTO.md` |
| Site | **no ar** sempre no SHA da `main` (cada integração publica sozinha; confira em `version.json`); domínio principal e `www` | Vercel, `version.json` |
| Banco hospedado | **no ar** com as janelas A e C completas e a 0257; igual ao repositório, menos 0236 e 0237 (de propósito) e a 0233 (proibida) | impressão digital de tabelas, políticas, gatilhos, índices, restrições, permissões e 737 funções, 29/12; 105 migrations registradas (02/01) |
| Migration 0261 (uma conversa só por par de pessoas) | testado com pedidos simultâneos · **no ar** desde 02/01/2027 | `verify_0261`; ROADMAP 214 |
| Migration 0262 (sala de espera do vídeo) | testado · **pendente** de autorização; sem ela, convidado não passa do aviso quando a sala de espera está ligada | `verify_0262`; ROADMAP 218 |
| Vídeo com 3 pessoas | **simulado** com o servidor LiveKit de verdade e três navegadores: 6 de 6 testes do roteiro | `tests/video/`; `ROTEIRO_TESTE_VIDEO.md` |
| Migrations pendentes: 0236 e 0237 (cerca de 30 dias depois da abertura) | testado e ensaiado do estado do hospedado até o P11 · **pendente** de propósito: precisam de tráfego real | `verify_promocao`, `verify_0236_0237` |
| Migration 0233 | **proibida** (substituída pela 0241) | lista branca do `PACOTE_OPERACIONAL_P2.md`; testes |
| Funções de borda | **10 de 10 no ar iguais ao repositório** (janelas B e C, 28 e 29/12) | comparação arquivo por arquivo depois de cada publicação |
| Financeiro Connect (`payments` + 0242) | testado ponta a ponta com a função real · **ensaio aprovado: 68/68** com Stripe TEST real, em sandbox isolada (27/12; repetido em 29/12 com o código publicado, execução 52565660695) · **no ar** (v38, 29/12) · H2 no publicado (29/12): cancelamento e contestação **aprovados**; aviso da contestação **no ar** (0257) | `run_e2e.mjs`; `ensaio_financeiro.mjs`; sequências aleatórias com o saldo batendo no centavo |
| Cobrança da plataforma (`platform-billing`) | **V1 aprovado: 20/20** com Stripe TEST real, em sandbox isolada (25/12) · **no ar** (v41, 28/12) | execução 51878564317; 2 furos de tarifa corrigidos na 0243 (aplicada em 28/12) |
| Segundo fator (MFA) | **pilha real** (cadastro, código, aal2, exigência) · telas do dono e recuperação **no ar desde 30/12**, jornada 8/8 (0258, ROADMAP 207) · dono com **1 aplicativo cadastrado em 30/12**; segundo aparelho e exigência **adiados para depois da operação real** (decisão do dono; não bloqueia a abertura) | job `pilha`; `12-segundo-fator.spec.mjs` |
| Rotinas | no ar: 40 ativas desde 28/12, com prazo de 30 s (0234). Antes: 38 ativas, sem falha do agendador em 7 dias, **mas de 1 a 4 em cerca de 187 chamadas estouram o tempo a cada 6 h** sem ninguém ver · **no ar desde 29/12:** resultado por execução (0241), 41 rotinas | leitura de `cron.job_run_details` e `net._http_response` |
| Backup e restauração | destino Backblaze B2 integrado · **cópia real no B2** (banco cifrado e 23 de 23 arquivos) e **restauração provada, 49 de 49** (28/12) · cópia automática **no ar desde 29/12**, de 3 em 3 h (1 h no Pro), com vigia externa; restauração da cópia nova 53 de 53; 7 dias de medição em curso (ROADMAP 204 a 206) | execuções 52404808267, 52413811409 e 52408570673; prova descartável encerrada em 29/12 (52443169291) |
| Dependências | 0 vulnerabilidades (produção, build e backup) | CI |
| Vercel | 107 deployments; 41 sem a guarda, públicos · contenção **pendente** | API, 26/12 |
| Vídeo com 3 aparelhos; parecer jurídico do vídeo; preços e Termos finais | **pendente** (proprietário) · limite de US$ 30 por mês na chave do OpenRouter **feito em 29/12** | `ROTEIRO_TESTE_VIDEO.md`, `LIMITES_CONSUMO_IA.md` |
