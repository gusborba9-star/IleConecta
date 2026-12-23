# Backup horário fora do Supabase — RPO de 1 hora no plano Free (23/12/2026)

**Estado:** workflow e script **prontos e provados em banco descartável; DESLIGADOS** (nada configurado, nada executado no hospedado). Ligar exige ações suas (abaixo). Meta **melhor esforço**: o plano Free não tem PITR nem backup diário baixável, e o GitHub Actions pode atrasar ou pular agendamentos.

## O que cada camada é (cópias separadas, provas separadas)
| Camada | Onde fica | Como é copiada | Prova local |
|---|---|---|---|
| Dados do PostgreSQL (`public`) | banco | `pg_dump -Fc` | `verify_backup_horario`, `backup_restore_local` (20/20) |
| Auth (usuários, fatores) | schema `auth`, no mesmo banco | mesmo dump (sensível: só sai **cifrado**) | idem |
| Metadados do Storage (`storage.buckets/objects`) | banco | mesmo dump | idem |
| Esquema e permissões (GRANT/RLS) | banco | `pg_dump -s` em arquivo separado | idem |
| **Bytes dos arquivos** | serviço de Storage (fora do PostgreSQL) | `rclone copy` pela API S3 do Supabase, **só acrescenta** | **não testável localmente** (sem serviço de Storage); só no hospedado |
Fora de qualquer backup do banco: segredos (recriar pelos NOMES), Edge Functions (repositório + fonte salva antes de publicar), webhooks Stripe, configuração do Auth (provedores, MFA, SMTP, URLs: exportar à parte) e Vercel.

## Como funciona (`scripts/backup/backup_horario.mjs` + `.github/workflows/backup-horario.yml`)
1. Roda a cada hora (minuto 17), só na `main`, **só se a variável do repositório `BACKUP_ATIVO` for `true`**, no ambiente `backup`.
2. Antes de copiar, mede a idade da cópia anterior; se > 90 min, **refaz a cópia e reprova a execução** (o GitHub avisa por e-mail): é o alarme de RPO violado.
3. Dump + esquema são **cifrados com `age`** (chave pública) antes de sair do runner e enviados a `db/AAAA-MM-DD/HHMM.dump.age`, `schema/…`, `manifest/…` (hash e tamanho do dump).
4. Retenção: horários por 48 h; depois só o das 00h UTC, por 30 dias.
5. Sem configuração completa o script não faz nada e diz **só os nomes** do que falta.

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
- Os bytes do Storage só são copiados quando as 3 variáveis S3 existem; sem elas o log avisa que os arquivos NÃO estão protegidos.
- Restauração hospedada **não foi ensaiada** (só local).
