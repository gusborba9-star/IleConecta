# Backup horário fora do Supabase — RPO de 1 hora no plano Free (23/12/2026)

> **25/12/2026:** execução, segredos, restauração e agendamento passaram a seguir `RECUPERACAO_DE_DESASTRES_NUVEM.md` (sem computador pessoal). As seções substituídas foram retiradas; o restante continua válido.

**Estado:** workflow e scripts **prontos e provados em ambiente descartável (PostgreSQL local + três servidores S3 emulados com assinatura SigV4 e cliente AWS reais); DESLIGADOS** (nada configurado, nada executado no hospedado). Capacidade **NÃO homologada**: faltam as credenciais externas (abaixo) e um ensaio contra o Supabase Storage e o destino reais. Ligar exige ações suas (abaixo). Meta **melhor esforço**: o plano Free não tem PITR nem backup diário baixável, e o GitHub Actions pode atrasar ou pular agendamentos.

> **Destino: Backblaze B2** desde a adaptação de 25/12/2026. Trava, retenção, chaves e o que falta provar: `BACKUP_B2.md`.

## Ritmo e cotas (medido em 29/12/2026)
| | Valor |
|---|---|
| estrutura lida do banco por cópia | 3,3 MB (eram 6,6 MB: o esquema era lido duas vezes; agora sai do próprio dump, texto idêntico) |
| dados hoje | cerca de 1 a 3 MB |
| cota de saída do Supabase Free, para o projeto inteiro | 5 GB por mês; acima dela o projeto pode responder 402 |
| de hora em hora | cerca de 4 GB por mês: **não cabe com segurança no Free** |
| **de 3 em 3 horas (atual)** | pouco mais de 1 GB por mês |
| no Pro (250 GB) | de hora em hora, com folga |

O ritmo é um número só, `INTERVALO_H` em `infra/vigia/ritmo.js`: vigia, limite de atraso, conferência do GitHub e ensaio leem dali, e um teste reprova se a agenda do banco (`backup_janela_agendar.sql`) não acompanhar. **Ao contratar o Pro:** trocar para 1, ajustar os dois horários do SQL e reaplicá-los.
No B2, conferir os arquivos já copiados passou de uma consulta por arquivo para uma listagem: com centenas de arquivos, a cota diária de consultas acabaria.

## O que cada camada é (cópias separadas, provas separadas)
| Camada | Onde fica | Como é copiada | Prova local |
|---|---|---|---|
| Dados do PostgreSQL (`public`) | banco | `pg_dump -Fc` | `verify_backup_horario`, `backup_restore_local` (20/20) |
| Auth (usuários, fatores) | schema `auth`, no mesmo banco | mesmo dump (sensível: só sai **cifrado**) | idem |
| Metadados do Storage (`storage.buckets/objects`) | banco | mesmo dump | idem |
| Esquema e permissões (GRANT/RLS) | banco | `pg_dump -s` em arquivo separado | idem |
| **Bytes dos arquivos** | serviço de Storage (fora do PostgreSQL) | `scripts/backup/storage_bytes.mjs` pela API S3 do Supabase: **cifrado com `age`, append-only, incremental, com manifesto sha256 e verificação** (nunca apaga nem sobrescreve) | `verify_storage_bytes` 34/34 com S3 emulado (cópia, incremental, versões, apagado-na-origem, corrupção, restauração, conferência cruzada com metadados). **Não** testado contra o Supabase Storage real |
Fora de qualquer backup do banco: segredos (recriar pelos NOMES), Edge Functions (repositório + fonte salva antes de publicar), webhooks Stripe, configuração do Auth (provedores, MFA, SMTP, URLs: exportar à parte) e Vercel.

## Como funciona (`scripts/backup/backup_horario.mjs` + `.github/workflows/backup-horario.yml`)
1. Roda quando a vigia externa aciona (no ritmo escolhido, só com a variável do repositório `BACKUP_ATIVO = true`) ou à mão (*Run workflow*, sem a variável: é assim que se faz a primeira cópia). Só na `main`, no ambiente `backup`. O agendador do GitHub não copia: só confere.
2. Antes de copiar, mede a idade da cópia anterior; se passar do limite do ritmo, **refaz a cópia e reprova a execução** (o GitHub avisa por e-mail): é o alarme de RPO violado.
3. **Bytes do Storage** (depois do dump): cada arquivo é **cifrado** e vai para `storage/<bucket>/<chave>.age` no destino; objeto alterado na origem vira versão em `storage-versoes/…/<sha256-16>` (o original do backup fica intacto); objeto apagado na origem **permanece** no backup enquanto alguma cópia guardada o usar (30 a 40 dias); cada rodada grava `storage-manifest/AAAA-MM-DD/HHMMSS.json` e é **verificada** na hora (md5 lido × ETag da origem × ETag gravado; sha256 no manifesto; nada da origem pode faltar). Falha de integridade reprova a execução. O log nunca mostra nomes de arquivo (o repositório é público); eles ficam no manifesto, no destino privado.
4. Dump, esquema e complementos são **cifrados com `age`** (chave pública) antes de sair do runner e enviados a `db/<execução>.dump.age`, `schema/…`, `complementos/…`; por último, com os arquivos conferidos, o **selo** `manifest/<execução>.json` (hash de tudo). Sem selo a execução não conta.
5. Retenção, por conjunto completo: horários por 48 h; depois só o primeiro de cada dia (UTC), por 30 dias. O vencido é escondido e o bucket o apaga 7 dias depois. Arquivos do Storage: ficam enquanto existirem na origem ou enquanto uma cópia guardada os usar; depois saem do mesmo jeito (`BACKUP_B2.md`, Prazos).
6. Sem configuração completa (inclusive a dos arquivos) a execução **reprova** e diz **só os nomes** do que falta: cópia parcial nunca termina verde.

## Restauração (ensaiada de ponta a ponta na pilha real do Supabase, com dados sintéticos)
Num projeto Supabase **novo e vazio** (os scripts recusam o de produção e recusam destino com dados):
1. Baixar o selo mais recente de `manifest/` e **os pedaços que ele nomeia** (nunca o mais recente de cada pasta); decifrar com `age -d -i chave-privada.txt`; conferir os `sha256` com o manifesto.
2. `RESTAURAR_DB_URL=… node scripts/backup/restaurar_projeto.mjs db.dump complementos.sql banco` — identidades (sem sessões: todos entram de novo), `public` com os privilégios padrão suspensos, buckets, e os complementos. Imprime os **nomes** dos segredos do cofre a recriar.
3. `RESTAURAR_S3_…=… node scripts/backup/storage_bytes.mjs restaurar <lista do selo>` — reenvia os arquivos pela API S3 (o Supabase cria a linha em `storage.objects`; restaurar as linhas do dump apontaria para versões que não existem).
4. `RESTAURAR_DB_URL=… node scripts/backup/restaurar_projeto.mjs db.dump complementos.sql donos` — devolve dono, metadados e datas; termina com erro se faltar arquivo.
5. Recriar os segredos do cofre e das funções, publicar as funções, apontar os webhooks e, **por último**, ligar as rotinas (voltam desligadas de propósito: `select cron.alter_job(jobid, active := true) from cron.job;`).
**O que o procedimento anterior perdia (corrigido em 24/12/2026):** os 7 gatilhos de `auth.users` (conta nova sem perfil nem casa), as políticas do Storage, o Realtime, as 38 rotinas, o histórico de migrations e o endurecimento dos privilégios padrão; e os arquivos voltariam sem o tipo, recusados pelos buckets.

## Versão do cliente S3
`@aws-sdk/client-s3` **`3.1197.0` exata**, 0 vulnerabilidades (`npm audit --omit=dev`), validada contra o S3 emulado e contra a API S3 **real** do Supabase (pilha local). Contra o projeto e o destino reais: pendente de credenciais.

## Credencial do banco: papel `backup_leitura` (parecer de 24/12/2026)
**Viável e adotado no lugar do `postgres`.** Criação: `supabase/ops/papel_backup_leitura.sql` (não é migration; altera o hospedado, exige autorização). Senha: `node scripts/backup/senha_papel_backup.mjs` no seu computador; o banco recebe só o verificador SCRAM, porque o projeto grava DDL no log.
- **Tem:** `LOGIN`, `BYPASSRLS`, `pg_read_all_data`, até 4 conexões, transações somente leitura por padrão.
- **Não tem:** escrita, exclusão, criação, administração, acesso a `postgres`/`service_role`, nem leitura em claro do cofre. Provado na pilha real do Supabase a cada PR (`pilha_real.mjs papel`), e o backup do CI é feito com ele.
- **Por que não menos:** o `postgres` não pode conceder `USAGE` no schema `auth` nem `SELECT` em 12 das relações dele; só `pg_read_all_data` alcança. Sem `BYPASSRLS` o dump falha e as rotinas somem.
- **Trava:** o workflow mede os privilégios antes de copiar e reprova credencial com escrita ou administração.
- **Nasce desligado:** o roteiro cria o papel sem login e sem senha, dentro de uma transação que se desfaz se qualquer conferência falhar. O login só é ligado pelo comando de `senha_papel_backup.mjs`, na hora do uso.
- **Risco que permanece (medido no hospedado em 24/12, só leitura):** quem obtiver a senha **lê** todos os dados, inclusive contas, hashes de senha, segredos de segundo fator e conversas. Não altera dado do projeto. A plataforma, porém, concede a **todos** os papéis escrita em três tabelas internas que o `postgres` não pode revogar: `net.http_request_queue`, `net._http_response` e `cron.job_run_details` (apagar registro). Na prática: fazer requisições de rede pelo banco; ler ou desviar uma chamada interna enquanto está na fila (os cabeçalhos levam segredos das rotinas, como o `cron_secret`); apagar o registro de execuções; agendar rotina própria. Também pode trocar a própria senha e criar tabelas temporárias.
- **Compensações:** papel **ligado só durante o uso** e suspenso logo depois com `supabase/ops/papel_backup_suspender.sql` (enquanto o agendamento contínuo não existir); segredo só no ambiente `backup`, restrito à `main`; TLS obrigatório; senha aleatória de 256 bits, nova a cada religação; sessões e tokens do Auth fora da cópia; nenhuma rotina de outro papel (`select count(*) from cron.job where username <> 'postgres'` = 0; hoje é 0). Suspeita de vazamento: suspender **e** trocar os segredos das rotinas no cofre.
- **Suspensão imediata:** o roteiro bloqueia novas entradas, retira a leitura e derruba as sessões abertas. Provado na pilha real com uma sessão aberta; pelo pooler hospedado, conferir no primeiro uso.

## Decisões em aberto do proprietário
1. **RPO contínuo de 1 hora: NÃO garantido.** O agendador do GitHub não entrega a cada hora (ver limites). Escolher disparador externo ou Pro + PITR.
2. **Arquivos de contas excluídas:** resolvido em 26/12: saem sozinhos em até 40 dias. Falta o texto M1 na Política, aprovado pelo advogado, **antes** da primeira cópia real.
3. **PITR:** ver a avaliação abaixo. Recomendação: não contratar na abertura.

## Critérios de aprovação (o ensaio imprime PASS/FAIL para cada um; basta um FAIL para reprovar)
| Tema | Critério | Itens |
|---|---|---|
| Integridade | sha256 dos três arquivos igual ao manifesto; cada arquivo do Storage com o sha256 do original | B1–B3, B9 |
| Completude | todas as tabelas `public` idênticas linha a linha ao dump; mesmas contagens de contas e arquivos; livros idênticos e imutáveis; mesmos gatilhos, políticas, rotinas e histórico | B4–B7 |
| Segurança | nada legível no destino; chave privada fora do GitHub; ambiente restrito à `main`; login e RLS funcionando no restaurado; rotinas voltam desligadas | B3, B7, B8 |
| RPO | idade da cópia ≤ 90 min no ensaio e cópia à mão imediatamente antes de cada etapa P3–P11. O RPO contínuo de 1 h é um critério separado, **não atendido** só com o agendador do GitHub (ver limites) | B10 |
| RTO | ≤ 60 min para baixar, decifrar e restaurar; o tempo para republicar funções, segredos e webhooks é anotado à parte | B10 |
| Evidência | relatório no bucket de evidências com `aprovado: true`, link da execução do workflow e saída do `p2_baseline.sql` antes e depois | — |

## PITR: vale a pena agora? (avaliação de 26/12/2026)
| Opção | Custo mensal aproximado | Perda possível no pior caso |
|---|---|---|
| Pro, backup diário | US$ 25 | até 24 h |
| Pro + B2 de hora em hora (vigia externa) | US$ 25 + centavos | cerca de 1 h |
| Pro + PITR de 7 dias | cerca de US$ 125, mais o computador maior que ele exige | minutos |

**Recomendação: Pro + B2 na abertura, sem PITR.** O dinheiro não some com o banco: toda cobrança, reembolso e comissão está também no Stripe e a conciliação refaz o que faltar. O que se perderia em 1 h são mensagens, publicações e reservas gratuitas.
**Contratar quando acontecer o primeiro:** mais de 50 vendas pagas por dia; ou uma hora perdida custar mais que cerca de R$ 600 em retrabalho; ou uma casa exigir por contrato. PITR não cobre arquivos nem a perda da conta: não substitui o B2.

## Limites honestos
- **O agendador do GitHub não entrega a cada hora.** Medido de 23 a 25/12 neste repositório: 6 disparos em cerca de 38 horários previstos, com intervalos de até 7h46. Ligado assim, o backup funciona como cópia de algumas vezes por dia e o alarme de 90 min vai disparar com frequência. Para RPO contínuo de 1 h, escolher: (a) um disparador externo de hora em hora que acione o *Run workflow* (por exemplo, rotina no banco com um token do GitHub restrito a este repositório; é alteração hospedada); ou (b) Pro + PITR.
- **RPO ≤ 1 h NÃO é garantido no Free**: a perda possível é de até ~1 h **mais** o atraso do agendador (alarme em 90 min). Garantia de minutos exige **Pro + PITR** (decisão e custo seus). A recomendação anterior, de PITR antes de cobrar de verdade, foi **revista em 26/12** (seção abaixo).
- Projeto Free pausa por inatividade (o heartbeat é preventivo). Pausado, o dump falha e o alarme dispara.
- Provado na pilha real: `ListBuckets`, cópia e reenvio. Não verificado: paginação em projetos grandes e as cotas de saída; o primeiro ensaio real deve ser feito à mão (*Run workflow*) e conferido.
- Arquivo apagado por engano na origem pode ser recuperado por cerca de 30 dias; depois, não.
- O GitHub desliga agendamentos de repositório público sem atividade por 60 dias.
- Restauração do backup de **produção** ainda **não foi ensaiada** (só a pilha real local, com dados sintéticos).
