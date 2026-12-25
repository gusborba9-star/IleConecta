# Backup horário fora do Supabase — RPO de 1 hora no plano Free (23/12/2026)

**Estado:** workflow e scripts **prontos e provados em ambiente descartável (PostgreSQL local + três servidores S3 emulados com assinatura SigV4 e cliente AWS reais); DESLIGADOS** (nada configurado, nada executado no hospedado). Capacidade **NÃO homologada**: faltam as credenciais externas (abaixo) e um ensaio contra o Supabase Storage e o destino reais. Ligar exige ações suas (abaixo). Meta **melhor esforço**: o plano Free não tem PITR nem backup diário baixável, e o GitHub Actions pode atrasar ou pular agendamentos.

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
1. Roda a cada hora (minuto 17), só na `main`, **só se a variável do repositório `BACKUP_ATIVO` for `true`**, no ambiente `backup`. À mão (*Run workflow*) roda mesmo sem a variável: é assim que se faz a primeira cópia.
2. Antes de copiar, mede a idade da cópia anterior; se > 90 min, **refaz a cópia e reprova a execução** (o GitHub avisa por e-mail): é o alarme de RPO violado.
3. **Bytes do Storage** (depois do dump): cada arquivo é **cifrado** e vai para `storage/<bucket>/<chave>.age` no destino; objeto alterado na origem vira versão em `storage-versoes/…/<sha256-16>` (o original do backup fica intacto); objeto apagado na origem **permanece** no backup; cada rodada grava `storage-manifest/AAAA-MM-DD/HHMMSS.json` e é **verificada** na hora (md5 lido × ETag da origem × ETag gravado; sha256 no manifesto; nada da origem pode faltar). Falha de integridade reprova a execução. O log nunca mostra nomes de arquivo (o repositório é público); eles ficam no manifesto, no destino privado.
4. Dump + esquema são **cifrados com `age`** (chave pública) antes de sair do runner e enviados a `db/AAAA-MM-DD/HHMM.dump.age`, `schema/…`, `manifest/…` (hash e tamanho do dump).
5. Retenção do dump: horários por 48 h; depois só a primeira cópia de cada dia (UTC), por 30 dias. Arquivos do Storage: nunca apagados.
6. Sem configuração completa (inclusive a dos arquivos) a execução **reprova** e diz **só os nomes** do que falta: cópia parcial nunca termina verde.

## Restauração (ensaiada de ponta a ponta na pilha real do Supabase, com dados sintéticos)
Num projeto Supabase **novo e vazio** (os scripts recusam o de produção e recusam destino com dados):
1. Baixar o mais recente de `db/`, `complementos/` e `manifest/`; decifrar com `age -d -i chave-privada.txt`; conferir os `sha256` com o manifesto.
2. `RESTAURAR_DB_URL=… node scripts/backup/restaurar_projeto.mjs db.dump complementos.sql banco` — identidades (sem sessões: todos entram de novo), `public` com os privilégios padrão suspensos, buckets, e os complementos. Imprime os **nomes** dos segredos do cofre a recriar.
3. `RESTAURAR_S3_…=… node scripts/backup/storage_bytes.mjs restaurar` — reenvia os arquivos pela API S3 (o Supabase cria a linha em `storage.objects`; restaurar as linhas do dump apontaria para versões que não existem).
4. `RESTAURAR_DB_URL=… node scripts/backup/restaurar_projeto.mjs db.dump complementos.sql donos` — devolve dono, metadados e datas; termina com erro se faltar arquivo.
5. Recriar os segredos do cofre e das funções, publicar as funções, apontar os webhooks e, **por último**, ligar as rotinas (voltam desligadas de propósito: `select cron.alter_job(jobid, active := true) from cron.job;`).
**O que o procedimento anterior perdia (corrigido em 24/12/2026):** os 7 gatilhos de `auth.users` (conta nova sem perfil nem casa), as políticas do Storage, o Realtime, as 38 rotinas, o histórico de migrations e o endurecimento dos privilégios padrão; e os arquivos voltariam sem o tipo, recusados pelos buckets.

## Versão do cliente S3
`@aws-sdk/client-s3` **`3.1197.0` exata**, 0 vulnerabilidades (`npm audit --omit=dev`), validada contra o S3 emulado e contra a API S3 **real** do Supabase (pilha local). Contra o projeto e o destino reais: pendente de credenciais.

## Requisitos do P2: nomes exatos (nunca me envie valores)
**GitHub → Settings → Environments → `backup`** (em *Deployment branches*, permitir **só `main`**: o repositório é público e sem isso outra branch poderia usar os segredos):
| Segredo | O que é | Obrigatório |
|---|---|---|
| `BACKUP_DB_URL` | `postgresql://backup_leitura.REF-DO-PROJETO:SENHA@HOST-DO-SESSION-POOLER:5432/postgres?sslmode=require`. Papel **só de leitura** (seção abaixo); com o `postgres` o workflow **reprova** | sim |
| `BACKUP_AGE_RECIPIENT` | chave **pública** `age1…` | sim |
| `BACKUP_RCLONE_REMOTE` | `DEST:nome-do-bucket` (o `DEST` é fixo) | sim |
| `BACKUP_DEST_TYPE` | `s3` | sim |
| `BACKUP_DEST_PROVIDER` | `Cloudflare` (R2), `AWS` ou `Other` (Backblaze) | sim |
| `BACKUP_DEST_ENDPOINT` | endereço S3 do destino (R2: `https://ID-DA-CONTA.r2.cloudflarestorage.com`) | sim |
| `BACKUP_DEST_REGION` | R2: `auto`; nos outros, a região do bucket | sim |
| `BACKUP_DEST_ACCESS_KEY_ID`, `BACKUP_DEST_SECRET_ACCESS_KEY` | credencial do destino, **restrita ao bucket**, com listar, ler, gravar e apagar | sim |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION` | Supabase → Storage → *S3 connection* (região `us-east-1`) | sim |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | chave S3 do Supabase. **Atenção:** ela ignora a RLS e também pode gravar e apagar; o Supabase não oferece versão só de leitura. O script só lista e lê | sim |

**Variável do repositório** (Settings → Secrets and variables → Actions → *Variables*; não a do ambiente): `BACKUP_ATIVO = true`, criada **só depois** do ensaio aprovado.
**Por que a credencial do destino precisa ler e apagar:** a cópia é relida para conferir o hash, e a retenção apaga as horárias com mais de 48 h (a orientação antiga, "só escrita/listagem", faria a conferência falhar).
**Trava do destino (proteção contra credencial vazada ou engano):** no R2, *Bucket lock rules*: 2 dias para `db/`, `schema/`, `complementos/`, `manifest/`; 30 dias para `storage/`, `storage-versoes/`, `storage-manifest/`. O R2 não guarda versões, então a trava é o que impede apagar ou sobrescrever.
**Chave `age`:** `age-keygen -o chave-privada.txt` no seu computador. A PRIVADA fica em dois lugares fora do GitHub (gerenciador de senhas + cópia offline). **Sem ela o backup é irrecuperável.**

**Chave `tax_id_key` do cofre:** os CPF/CNPJ das casas ficam cifrados no banco com ela, e valores do cofre **não** entram no backup. Copie o valor uma vez (SQL Editor: `select decrypted_secret from vault.decrypted_secrets where name = 'tax_id_key';`) para o gerenciador de senhas, junto da chave `age`. **Sem ela os documentos voltam ilegíveis.** O ensaio confere. Os demais segredos do cofre podem ser recriados (`vapid_private` novo obriga cada pessoa a aceitar os avisos de novo).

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
2. **Arquivos de contas excluídas:** o backup nunca os apaga. Falta definir o prazo de retenção e a forma de eliminação (LGPD), de preferência com o advogado, **antes** de ligar o agendamento contínuo.

## Procedimento de execução
1. Criar o papel `backup_leitura` (desligado); no dia, ligar com senha nova (seção acima); cadastrar os segredos acima; ligar a trava do bucket.
2. `supabase/ops/p2_baseline.sql` (leitura): todas as linhas `ok`; guardar a saída.
3. Actions → *Backup horario* → *Run workflow* (branch `main`). Aprova: verde, `0 falha(s)`, `0 problema(s)`, quantidade de arquivos igual à de `storage.objects` (23 em 24/12).
4. **Em até 90 minutos** (senão o RPO do ensaio reprova; basta rodar o passo 3 de novo), no computador: `bash scripts/backup/ensaio_local.sh ~/ensaio.env`. Modelo do arquivo: `scripts/backup/ensaio.env.exemplo`, com uma credencial do destino **só de leitura**, diferente da do GitHub. O roteiro baixa, decifra, confere hashes, sobe um Supabase local, restaura, compara linha a linha com o dump, testa login e RLS, mede os tempos, grava `relatorio-ensaio-….json` (sem dados pessoais) e destrói tudo.
   Terminada a cópia do passo 3, rodar `papel_backup_suspender.sql`: o ensaio não usa o banco de produção.
5. Aprovado: criar `BACKUP_ATIVO = true` (ver o limite do agendador abaixo). Repetir o passo 4 todo mês.
**Computador do ensaio:** Docker em execução, Supabase CLI, Node 22, Python 3, cliente PostgreSQL **17**, `age` e `rclone` (Windows: WSL2 com Ubuntu). Cerca de 10 GB livres.

## Critérios de aprovação (o ensaio imprime PASS/FAIL para cada um; basta um FAIL para reprovar)
| Tema | Critério | Itens |
|---|---|---|
| Integridade | sha256 dos três arquivos igual ao manifesto; cada arquivo do Storage com o sha256 do original | B1–B3, B9 |
| Completude | todas as tabelas `public` idênticas linha a linha ao dump; mesmas contagens de contas e arquivos; livros idênticos e imutáveis; mesmos gatilhos, políticas, rotinas e histórico | B4–B7 |
| Segurança | nada legível no destino; chave privada fora do GitHub; ambiente restrito à `main`; login e RLS funcionando no restaurado; rotinas voltam desligadas | B3, B7, B8 |
| RPO | idade da cópia ≤ 90 min no ensaio e cópia à mão imediatamente antes de cada etapa P3–P11. O RPO contínuo de 1 h é um critério separado, **não atendido** só com o agendador do GitHub (ver limites) | B10 |
| RTO | ≤ 60 min para baixar, decifrar e restaurar; o tempo para republicar funções, segredos e webhooks é anotado à parte | B10 |
| Evidência | `relatorio-ensaio-….json` com `aprovado: true`, link da execução do workflow e saída do `p2_baseline.sql` antes e depois | — |

## Limites honestos
- **O agendador do GitHub não entrega a cada hora.** Medido em 23–24/12 neste repositório: 2 disparos (02h40 e 10h26 UTC) em cerca de 14 horários previstos. Ligado assim, o backup funciona como cópia de algumas vezes por dia e o alarme de 90 min vai disparar com frequência. Para RPO contínuo de 1 h, escolher: (a) um disparador externo de hora em hora que acione o *Run workflow* (por exemplo, rotina no banco com um token do GitHub restrito a este repositório; é alteração hospedada); ou (b) Pro + PITR.
- **RPO ≤ 1 h NÃO é garantido no Free**: a perda possível é de até ~1 h **mais** o atraso do agendador (alarme em 90 min). Garantia de minutos exige **Pro + PITR** (decisão e custo seus). Recomendação: PITR antes de qualquer cobrança LIVE; este backup fica como segunda camada independente do provedor.
- Projeto Free pausa por inatividade (o heartbeat é preventivo). Pausado, o dump falha e o alarme dispara.
- Provado na pilha real: `ListBuckets`, cópia e reenvio. Não verificado: paginação em projetos grandes e as cotas de saída; o primeiro ensaio real deve ser feito à mão (*Run workflow*) e conferido.
- Arquivo apagado ou alterado por engano na origem **continua no backup** (append-only); o custo de armazenamento só cresce — a limpeza do destino é decisão sua e manual. Isso inclui arquivo de conta excluída: o prazo para apagá-lo do backup (LGPD) é uma decisão sua ainda em aberto.
- O GitHub desliga agendamentos de repositório público sem atividade por 60 dias.
- Restauração do backup de **produção** ainda **não foi ensaiada** (só a pilha real local, com dados sintéticos).
