# Painel de lançamento — estado vigente em 25/12/2026

Estados: **testado** = provado localmente ou no CI · **pilha real** = provado no Supabase real local (CI) · **simulado** = o fornecedor externo é de mentira · **pendente** = depende de autorização, credencial ou serviço externo · **no ar** = em produção. Divergências, uma a uma: `MATRIZ_NIVELAMENTO.md`. P2 e P3 pelo celular: `ROTEIRO_P2_P3_CELULAR.md`. Roteiro e detalhe: `FECHAMENTO_TECNICO_2026-12-24.md`. Histórico: `historico/PAINEL_LANCAMENTO_ATE_2026-12-23.md`.

| Camada | Estado | Evidência |
|---|---|---|
| Site | **no ar** no SHA `5b28bbf` (`main`, merge da #434 em 25/12); 0 erros de execução na hora seguinte | Vercel, `version.json` |
| Banco hospedado | **no ar** na 0230; **idêntico ao repositório até a 0230** (3.069 objetos iguais, 1 diferença textual aceita) | `comparar.mjs banco` com a impressão digital lida em 25/12 |
| Migrations 0231, 0232, 0234–0243 | testado · **pendente** de promoção | `verify_*`, job `pilha` |
| Migration 0233 | **proibida** (substituída pela 0241) | lista branca do `PACOTE_OPERACIONAL_P2.md`; testes |
| Funções de borda | 9 das 10 à frente do hospedado (só `send-email` igual) · testado · **pendente** de publicação | comparação fonte a fonte em 25/12 |
| Financeiro Connect (`payments` + 0242) | testado ponta a ponta com a função real · Stripe **simulado** · H2 **pendente** | `run_e2e.mjs` 127/127 |
| Cobrança da plataforma (`platform-billing`) | testado · Stripe **simulado** para queda/retomada · V1 **pendente** | autoteste 20/20; confronto real Stripe TEST × livro: valores e reembolsos batem, 2 furos de tarifa corrigidos na 0243 (não aplicada) |
| Segundo fator (MFA) | **pilha real** (cadastro, código, aal2, exigência) · em produção **pendente** (0 fatores cadastrados) | job `pilha` |
| Rotinas | no ar: 38 ativas, 38.640 execuções em 7 dias sem falha do agendador, **mas 4 de 186 chamadas estouraram o tempo em cerca de 6 h** sem ninguém ver · a correção (0234/0241) está **pendente** | leitura de `cron.job_run_details` e `net._http_response` |
| Backup e restauração | procedimento **provado na pilha real** (dados sintéticos) · backup de produção **não existe** | job `pilha`; `BACKUP_HORARIO_RPO.md` |
| Dependências | 0 vulnerabilidades (produção, build e backup) | CI |
| Vercel | 104 previews e 46 deployments antigos de produção expostos sem a guarda · contenção **pendente** | `inventario_deployments.csv` |
| Vídeo com 3 aparelhos; parecer jurídico do vídeo; teto de gasto de IA; preços e Termos finais | **pendente** (proprietário) | `ROTEIRO_TESTE_VIDEO.md`, `LIMITES_CONSUMO_IA.md` |
