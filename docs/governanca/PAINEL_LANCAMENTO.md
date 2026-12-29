# Painel de lançamento — estado vigente em 28/12/2026

Estados: **testado** = provado localmente ou no CI · **pilha real** = provado no Supabase real local (CI) · **simulado** = o fornecedor externo é de mentira · **pendente** = depende de autorização, credencial ou serviço externo · **no ar** = em produção. Divergências, uma a uma: `MATRIZ_NIVELAMENTO.md`. P2 e P3 pelo celular: `ROTEIRO_P2_P3_CELULAR.md`. Roteiro e detalhe: `FECHAMENTO_TECNICO_2026-12-24.md`. Histórico: `historico/PAINEL_LANCAMENTO_ATE_2026-12-23.md`.

| Camada | Estado | Evidência |
|---|---|---|
| Produto, ponta a ponta | **testado**: 76 jornadas e as telas no navegador, com login, API, banco e 10 funções reais; também com o banco e as funções de cada intervalo entre janelas · fornecedores externos **simulados** | `tests/jornadas/`; `LANCAMENTO.md` |
| Site | **no ar** sempre no SHA da `main` (cada integração publica sozinha; confira em `version.json`); domínio principal e `www` | Vercel, `version.json` |
| Banco hospedado | **no ar** com a janela A aplicada em 28/12 (19 migrations); igual ao repositório nas etapas P4 a P6 até a 0254 · **falta a 0255**: sem ela, pagamento confirmado depois do prazo dá erro (nenhum ocorreu) | impressão digital de tabelas, políticas, gatilhos, índices, permissões e 726 funções, 28/12 |
| Migrations pendentes: 0255; 0241 e 0242 (janela C); 0236 e 0237 (cerca de 30 dias depois) | testado e ensaiado do estado do hospedado até o P11 · **pendente** de promoção | `verify_promocao`, `verify_0255`, job `pilha` |
| Migration 0233 | **proibida** (substituída pela 0241) | lista branca do `PACOTE_OPERACIONAL_P2.md`; testes |
| Funções de borda | 9 das 10 à frente do hospedado (só `send-email` igual) · testado · **pendente** de publicação | comparação fonte a fonte em 25/12 |
| Financeiro Connect (`payments` + 0242) | testado ponta a ponta com a função real · **ensaio aprovado: 68/68** com Stripe TEST real, em sandbox isolada (27/12, execução 52185154490, `main` em `5b6e2ea`) · publicação e H2 **pendentes** | `run_e2e.mjs`; `ensaio_financeiro.mjs`; sequências aleatórias com o saldo batendo no centavo |
| Cobrança da plataforma (`platform-billing`) | **V1 aprovado: 20/20** com Stripe TEST real, em sandbox isolada (25/12) · publicação **pendente** | execução 51878564317; 2 furos de tarifa corrigidos na 0243 (aplicada em 28/12) |
| Segundo fator (MFA) | **pilha real** (cadastro, código, aal2, exigência) · em produção **pendente** (0 fatores cadastrados) | job `pilha` |
| Rotinas | no ar: 40 ativas desde 28/12, com prazo de 30 s (0234). Antes: 38 ativas, sem falha do agendador em 7 dias, **mas de 1 a 4 em cerca de 187 chamadas estouram o tempo a cada 6 h** sem ninguém ver · o resultado por execução (0241) está **pendente** | leitura de `cron.job_run_details` e `net._http_response` |
| Backup e restauração | destino Backblaze B2 integrado · **cópia real no B2** (banco cifrado e 23 de 23 arquivos) e **restauração provada, 49 de 49** (28/12) · cópia automática de hora em hora **pendente**: hoje só existe a cópia feita à mão | execuções 52404808267, 52413811409 e 52408570673 |
| Dependências | 0 vulnerabilidades (produção, build e backup) | CI |
| Vercel | 107 deployments; 41 sem a guarda, públicos · contenção **pendente** | API, 26/12 |
| Vídeo com 3 aparelhos; parecer jurídico do vídeo; teto de gasto de IA; preços e Termos finais | **pendente** (proprietário) | `ROTEIRO_TESTE_VIDEO.md`, `LIMITES_CONSUMO_IA.md` |
