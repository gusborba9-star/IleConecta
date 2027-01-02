# Fechamento técnico integrado — 24/12/2026

Documento único de fechamento: o que entrou, o que foi corrigido, o que falta e o roteiro executável. **Atualização de 24/12, 08h: a #429 foi integrada (`main` = `ab07036`), a produção está READY e o proprietário conferiu login e painel (P1b concluído). Nada foi aplicado no banco nem nas funções hospedadas.** O texto abaixo é o registro do momento do fechamento. Base: `main` `66dba2d`. PR: **#429** (branch `fechamento-tecnico`), que contém a #427 e a #428.

## 1. Falhas encontradas e corrigidas
Todas existiam na `main`; nenhuma era vista porque **o CI não rodava banco, funções, financeiro nem backup**.
| # | Gravidade | Falha | Efeito se fosse ao ar | Correção e prova |
|---|---|---|---|---|
| 1 | **crítica** | 0242 e 0239 só aceitavam `re_` e `fre_`; o Stripe usa `pyr_` no reembolso de Pix e `fr_` na devolução de comissão (`fre_` não existe) | todo estorno parcial com comissão e todo estorno de Pix fora do fluxo total seria recusado, com o aviso repetindo em erro | regex corrigida antes de qualquer aplicação; objetos reais do Stripe TEST; E2E F1 a F3b |
| 2 | **crítica (já em produção)** | `payments`: reembolso total depois de um parcial feito no painel do Stripe reaproveitava o parcial como se fosse o total | cliente sem o restante e livro dizendo que recebeu | devolve o que falta; sem prova do valor, não faz nada; 3 testes e E2E F2/F3. **Até o P8: não faça reembolso parcial no painel do Stripe** |
| 3 | **crítica** | restauração perdia 7 gatilhos de `auth.users`, políticas do Storage, Realtime, rotinas, histórico e o endurecimento dos privilégios padrão | conta nova sem perfil nem casa; tabelas futuras graváveis por visitante | `complementos.sql` + `restaurar_projeto.mjs`; job `pilha` |
| 4 | alta | cópia dos arquivos não guardava o tipo | o Supabase recusaria todos na restauração | tipo e cache preservados; pilha real |
| 5 | alta | `limpeza_dados_de_teste.sql` só conhecia o esquema até a 0128 | falharia no dia do lançamento com qualquer contestação de teste | cobre 0238–0242, aborta com qualquer registro LIVE; 35/35 no esquema novo, 29/29 no hospedado de hoje |
| 6 | alta | E2E financeiro quebrado desde a 0238 e simulador do Stripe parado em novembro | regressões invisíveis | simulador com o contrato real; de 107 para 127 verificações |
| 7 | média | 7 funções com `supabase-js@2` flutuante | versão diferente a cada publicação | `2.118.0` exata; teste impede voltar |
| 8 | média | 8 dependências do app sem uso (55 pacotes); `pg` não declarado | superfície e build maiores | removidas; `pg` exato |
| 9 | baixa | sem política de conteúdo no site | — | `frame-ancestors`, `base-uri`, `object-src` |

## 2. PRs e branches
| PR | Destino | Motivo |
|---|---|---|
| #427, #428 | **aproveitadas** dentro da #429 | conteúdo integral por merge |
| #5 | **recuperada** na #429 | a dependência seguia sem uso (e mais 7) |
| #220 | substituída | mesma correção, na 0231 (o número 0109 já tinha outro uso) |
| #257 | substituída | textos entraram pela #258 |
| #6 | já contida | o último commit dela é ancestral da `main` |
| #1 | obsoleta | plugin do Vite já corrigido por outro caminho |
| #2, #4 | obsoletas | descrevem 17%, retenção de 72 h e reserva; a regra vigente é 15%/4%, cobrança direta, sem retenção |
| #139 | obsoleta | arquitetura com Efí, substituída pela decisão do proprietário de 12/11 (Stripe para tudo); trechos de Central de Conexões e Studio ficam como ideia, sem compromisso |
| #426 | fora | só CI; nunca integrar |
Das cerca de 430 branches, todas têm PR integrada com o mesmo conteúdo, menos 21, conferidas uma a uma: as das PRs acima, as já substituídas (#11, #13, #14, #37, #115, #404) e sobras cujo conteúdo já está na `main`. Nenhuma correção válida ficou de fora. Apagar branches é opcional e não foi feito.

## 3. Testes que valem como evidência
| O que | Onde | Resultado |
|---|---|---|
| Unitários e de coerência | CI e local | todos passam |
| Banco 0001–0242, reversões, concorrência, segurança (RLS, DEFINER, grants) | CI, job `banco` | todas as etapas passam |
| Edge Function `payments` real no Deno + banco (Stripe simulado) | CI, job `banco` | 127/127 |
| Assistente real no Deno (modelo simulado) | CI, job `banco` | passa |
| **Supabase real local**: 239 migrations aplicadas como `postgres`, sem superusuário e sem a 0233; Auth, isolamento entre casas, livro imutável, MFA, Storage; backup, destruição e restauração | CI, job `pilha` | passa em todas as fases |
| Interface (Playwright, API simulada, com acessibilidade) | CI, 4 partes | passa |
| Build, lint, tipos, auditoria de dependências (produção, build, backup) | CI | passa |
**Não provado, e por quê:** Stripe real (V1 e H2: chave e autorização); backup e restauração com dados reais (credenciais); Realtime ao vivo; vídeo com 3 aparelhos; carga na infraestrutura hospedada.

## 4. O que depende de fora
| # | Bloqueio | Quem | Próximo passo |
|---|---|---|---|
| E1 | Integrar a #429 | proprietário | autorizar o merge (publica o site; nada muda no banco) |
| E2 | Backup real: destino externo, chave `age`, segredos do ambiente `backup` | proprietário | `BACKUP_HORARIO_RPO.md`; eu confiro a primeira execução |
| E3 | V1: ambiente `stripe-teste` com `STRIPE_TEST_SECRET` | proprietário | cadastrar e autorizar |
| E4 | Migrations, segredo `edge_base_url` e publicação de funções | proprietário autoriza; eu executo | uma autorização por etapa do §5 |
| E5 | H2: ampliar os eventos dos endpoints TEST e pôr os segredos deles na lista | proprietário | depois do P8 |
| E6 | Primeiro segundo fator do dono (feito em 30/12; segundo aparelho e exigência só depois da operação real) | proprietário | — |
| E7 | Supabase Pro + PITR; plano comercial da Vercel | proprietário | decisão de custo, antes da cobrança real |
| E8 | Conta Stripe LIVE, webhooks LIVE, Termos/parecer, preços, teto de IA no provedor, teste de vídeo | proprietário | antes da abertura |
| E9 | Contenção dos deployments antigos da Vercel | proprietário autoriza; eu executo | `ISOLAMENTO_VERCEL_E_PREVIEWS.md` §3 |

## 5. Roteiro único de homologação e promoção
Regra: uma etapa por vez, autorização própria, só avança com a confirmação; divergência = **PARE**. Hashes e lista branca: `PACOTE_OPERACIONAL_P2.md` §2. Detalhe e reversão: `PLANO_PROMOCAO_UNICO_0231_0237.md` §6 e `PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §3.5.
| Etapa | Fazer | Só avança se | Pare e reverta se |
|---|---|---|---|
| P1b | merge da #429 | checks verdes no SHA; produção READY; `version.json` = SHA; login e painel abrem | erro novo → *Instant Rollback* |
| P2 | `p2_baseline.sql`; backup completo (dump + complementos + arquivos); fontes das funções; criar `edge_base_url`; **restaurar o backup num projeto descartável** | baseline toda `ok`; B1–B10 comprovados | qualquer critério falha |
| P3 | V1 (workflow `stripe-teste-idempotencia`) | 20/20 em modo TESTE | qualquer FAIL → não seguir para o P6 |
| P4 | 0231 → 0232 | impressão digital igual à do repositório | diferença inesperada |
| P5 | 0238 → 0239 → 0240 | livros 57/49 com o mesmo checksum; escrita recusada; exigência de MFA desligada | checksum mudou |
| P6 | 0234 → 0235 → 0243 | 38 rotinas iguais; 6 rotinas com chamada rastreada | agenda diferente |
| P7 | `purge-files` → `account-recovery` → `support-admin` → `video` → `platform-billing`; depois, sem pressa, `push-notify`, `conecta`, `assistant-chat` | fonte = repositório; 401 sem segredo; 1 rodada sem anomalia | 5xx novo |
| P8 | `p8_precheck.sql`; **0241 → 0242 → `payments`**; `p8_poscheck.sql` em 15 e 45 min | todas as linhas `ok` | reverter `payments`, 0242, 0241, nesta ordem |
| P9 | H2 no Stripe TEST: cartão **e Pix**, total, parcial, parcial seguido de total, disputa, aviso perdido | cada linha da tabela com o esperado | lançamento duplicado, sem transação ou de outro modo |
| P10 | segundo fator do dono, teste de recuperação, ligar a exigência | dono opera em aal2; sem ele, recusado | dono sem acesso |
| Abertura | Pro/PITR; Stripe LIVE; `limpeza_dados_de_teste.sql` (simular, conferir, executar); 1 cobrança real mínima de Pix e 1 de cartão, com reembolso; conter previews | §6 | qualquer divergência no livro |
| P11 | 0236 → 0237, cerca de 30 dias depois | assessor sem alerta novo | — |
**0233: nunca.** Conferência permanente depois do P8: `select position('cron_edge_runs' in pg_get_functiondef('public.health_cron()'::regprocedure)) > 0;` = `true`.

## 6. Critério objetivo de "pronto para lançamento"
Todos verdadeiros, com evidência guardada: (1) P1b a P8 concluídos (o P10, segundo fator, foi adiado pelo dono para depois da operação real); (2) `ledger_divergencias` sem linha não explicada e 0 eventos Stripe sem processar por 7 dias; (3) backup de produção restaurado num projeto descartável com B1–B10, há menos de 30 dias, e PITR ativo; (4) V1 e H2 aprovadas e a cobrança real mínima conciliada com o livro, centavo a centavo; (5) dono com segundo fator e exigência ligada; (6) nenhuma rotina em `erro_envio`, `sem_conclusao` ou tempo esgotado por 7 dias; (7) previews sem guarda contidos; (8) Termos, preços, teto de IA e vídeo decididos pelo proprietário; (9) dados de teste removidos.

## 7. Riscos residuais
| Risco | Nível | Tratamento |
|---|---|---|
| Produção não tem backup nem ponto de retorno | **alto** | E2 e E7 |
| Reembolso parcial pelo painel do Stripe com a `payments` v37 | **alto até o P8** | não fazer parcial |
| Rotinas com tempo esgotado sem alarme (3 em 24 h) | médio | P6 e P8 |
| Deployments antigos públicos com código antigo apontando para produção | médio | E9; a RLS continua valendo |
| Projeto Free pausa por inatividade | médio | E7; heartbeat é paliativo |
| Um único administrador e nenhum segundo fator | médio | P10; cadastrar um segundo administrador |
| Proteção contra senha vazada desligada (exige Pro) | baixo | E7 |
| Assinatura do registro npm não conferida (`npm audit signatures` bloqueado no executor) | baixo | integridade sha512 fixada no lockfile |
