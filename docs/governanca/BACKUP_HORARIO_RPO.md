# Backup horário fora do Supabase — RPO de 1 hora no plano Free (23/12/2026)

**Estado:** workflow e scripts **prontos e provados em ambiente descartável (PostgreSQL local + três servidores S3 emulados com assinatura SigV4 e cliente AWS reais); DESLIGADOS** (nada configurado, nada executado no hospedado). Capacidade **NÃO homologada**: faltam as credenciais externas (abaixo) e um ensaio contra o Supabase Storage e o destino reais. Ligar exige ações suas (abaixo). Meta **melhor esforço**: o plano Free não tem PITR nem backup diário baixável, e o GitHub Actions pode atrasar ou pular agendamentos.

## O que cada camada é (cópias separadas, provas separadas)
| Camada | Onde fica | Como é copiada | Prova local |
|---|---|---|---|
| Dados do PostgreSQL (`public`) | banco | `pg_dump -Fc` | `verify_backup_horario`, `backup_restore_local` (20/20) |
| Auth (usuários, fatores) | schema `auth`, no mesmo banco | mesmo dump (sensível: só sai **cifrado**) | idem |
| Metadados do Storage (`storage.buckets/objects`) | banco | mesmo dump | idem |
| Esquema e permissões (GRANT/RLS) | banco | `pg_dump -s` em arquivo separado | idem |
| **Bytes dos arquivos** | serviço de Storage (fora do PostgreSQL) | `scripts/backup/storage_bytes.mjs` pela API S3 do Supabase: **append-only, incremental, com manifesto sha256 e verificação** (nunca apaga nem sobrescreve) | `verify_storage_bytes` 24/24 com S3 emulado (cópia, incremental, versões, apagado-na-origem, corrupção, restauração, conferência cruzada com metadados). **Não** testado contra o Supabase Storage real |
Fora de qualquer backup do banco: segredos (recriar pelos NOMES), Edge Functions (repositório + fonte salva antes de publicar), webhooks Stripe, configuração do Auth (provedores, MFA, SMTP, URLs: exportar à parte) e Vercel.

## Como funciona (`scripts/backup/backup_horario.mjs` + `.github/workflows/backup-horario.yml`)
1. Roda a cada hora (minuto 17), só na `main`, **só se a variável do repositório `BACKUP_ATIVO` for `true`**, no ambiente `backup`.
2. Antes de copiar, mede a idade da cópia anterior; se > 90 min, **refaz a cópia e reprova a execução** (o GitHub avisa por e-mail): é o alarme de RPO violado.
3. **Bytes do Storage** (depois do dump): cópia incremental para `storage/<bucket>/<chave>` no destino; objeto alterado na origem vira versão em `storage-versoes/…/<sha256-16>` (o original do backup fica intacto); objeto apagado na origem **permanece** no backup; cada rodada grava `storage-manifest/AAAA-MM-DD/HHMMSS.json` e é **verificada** na hora (md5 lido × ETag da origem × ETag gravado; sha256 no manifesto; nada da origem pode faltar). Falha de integridade reprova a execução.
4. Dump + esquema são **cifrados com `age`** (chave pública) antes de sair do runner e enviados a `db/AAAA-MM-DD/HHMM.dump.age`, `schema/…`, `manifest/…` (hash e tamanho do dump).
5. Retenção do dump: horários por 48 h; depois só o das 00h UTC, por 30 dias.
6. Sem configuração completa o script não faz nada e diz **só os nomes** do que falta.

## Restauração (ensaiada só em ambiente descartável)
1. **Auth → public → Storage (metadados)**: seguir `PLANO_DE_REVERSAO_E_INCIDENTES.md` (ordem, GRANTs do `schema/…`, segredos pelos nomes). Em projeto novo, as linhas padrão de `storage.buckets` devem ser removidas antes de restaurar os dados do schema `storage` (senão há chave duplicada).
2. **Bytes**: com o manifesto desejado (o mais recente = estado atual; um anterior = estado de antes de uma exclusão), `restaurar({ dst, destinoBucket, prefixo, alvo, manifesto, incluirVersoes })` de `scripts/backup/storage_bytes.mjs` recria os objetos no S3 do projeto restaurado conferindo o sha256 (versões só com `incluirVersoes`). Os buckets precisam existir no projeto (vêm dos metadados).
3. **Conferência cruzada obrigatória**: `conferirMetadados({ alvo, linhas })` com as linhas de `storage.objects` restauradas — zero faltando e zero tamanho divergente — antes de reabrir o serviço.

## Versão do cliente S3
O `package.json` do backup está em `@aws-sdk/client-s3` 3.700.0 (26 achados no total, 18 críticos). Correção recomendada: **`3.1197.0` exata** (sem `^`/`latest`), testada só em cópia descartável (`verify_storage_bytes` 24/24); **validação contra o Supabase Storage e o destino reais continua pendente** de credenciais. Detalhe: `PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §2.2.

## O que você precisa fazer (ações suas; nunca me envie valores)
1. **Destino externo** privado e com versionamento (Cloudflare R2, Backblaze B2 ou S3). Crie uma credencial **só de escrita/listagem** no bucket.
2. **Chave `age`:** `age-keygen` no seu computador; guarde a chave PRIVADA (`AGE-SECRET-KEY-…`) fora do GitHub (gerenciador de senhas + cópia offline). Só a PÚBLICA (`age1…`) vai para o GitHub.
3. **Usuário de leitura do banco:** em Supabase → Database → *Connect* use a *connection string do pooler em modo sessão* (a direta é só IPv6 e o runner do GitHub é IPv4) com um papel de leitura.
4. GitHub → Settings → Environments → novo ambiente `backup` → *Secrets*: `BACKUP_DB_URL`, `BACKUP_AGE_RECIPIENT` (a chave pública), `BACKUP_RCLONE_REMOTE` (ex.: `DEST:nome-do-bucket`), `BACKUP_DEST_TYPE`, `BACKUP_DEST_PROVIDER`, `BACKUP_DEST_ENDPOINT`, `BACKUP_DEST_ACCESS_KEY_ID`, `BACKUP_DEST_SECRET_ACCESS_KEY`; para os **bytes**: `BACKUP_S3_ENDPOINT`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `BACKUP_S3_REGION` (Supabase → Storage → *S3 connection*).
5. Rodar o workflow uma vez à mão (*Run workflow*) e conferir o bucket; depois criar a variável `BACKUP_ATIVO = true`.
6. **Ensaio de restauração mensal:** baixar o dump mais recente, `age -d -i chave-privada.txt -o db.dump db/…dump.age`, `pg_restore -l db.dump` (lista) e restaurar em banco descartável seguindo o roteiro de `PLANO_DE_REVERSAO_E_INCIDENTES.md` (Auth antes do `public`, reaplicar GRANTs do `schema/…`, recriar segredos pelos nomes). Compare contagens e checksum dos livros (57 e 49 linhas no hospedado hoje).

## Limites honestos
- **RPO ≤ 1 h NÃO é garantido no Free**: a perda possível é de até ~1 h **mais** o atraso do agendador (alarme em 90 min). Garantia de minutos exige **Pro + PITR** (decisão e custo seus). Recomendação: PITR antes de qualquer cobrança LIVE; este backup fica como segunda camada independente do provedor.
- Projeto Free pausa por inatividade (o heartbeat é preventivo). Pausado, o dump falha e o alarme dispara.
- Os bytes do Storage só são copiados quando as 3 variáveis S3 existem; sem elas o log avisa que os arquivos NÃO estão protegidos. Não verificado: comportamento do endpoint S3 do Supabase com `ListBuckets`/paginação de projetos grandes e as cotas de saída; o primeiro ensaio real deve ser feito à mão (*Run workflow*) e conferido.
- Arquivo apagado ou alterado por engano na origem **continua no backup** (append-only); o custo de armazenamento só cresce — a limpeza do destino é decisão sua e manual.
- Restauração hospedada **não foi ensaiada** (só local).
