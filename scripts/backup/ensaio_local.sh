#!/bin/bash
# Ensaio de restauração do backup REAL, do começo ao fim, num Supabase local e descartável (Docker). Ver docs/governanca/BACKUP_HORARIO_RPO.md.
# Uso:  bash scripts/backup/ensaio_local.sh /caminho/ensaio.env      (modelo: scripts/backup/ensaio.env.exemplo; fora do repositório, chmod 600)
# Só lê o destino do backup. Nunca toca no projeto hospedado. No fim (ou se falhar) destrói a pilha e apaga tudo o que foi decifrado.
set -euo pipefail
raiz="$(cd "$(dirname "$0")/../.." && pwd)"; conf="${1:?informe o arquivo ensaio.env}"
for c in docker supabase node npm python3 pg_dump pg_restore psql age rclone; do command -v "$c" >/dev/null || { echo "Falta instalar: $c"; exit 2; }; done
pg_dump --version | grep -q ' 17' || { echo "O cliente PostgreSQL precisa ser o 17 ($(pg_dump --version))"; exit 2; }
docker info >/dev/null 2>&1 || { echo "O Docker não está rodando"; exit 2; }
set -a; . "$conf"; set +a
export RCLONE_CONFIG_DEST_TYPE=s3 RCLONE_CONFIG_DEST_PROVIDER="${BACKUP_DEST_PROVIDER:-Cloudflare}" RCLONE_CONFIG_DEST_ENDPOINT="$BACKUP_DEST_ENDPOINT" RCLONE_CONFIG_DEST_REGION="${BACKUP_DEST_REGION:-auto}"
export RCLONE_CONFIG_DEST_ACCESS_KEY_ID="$BACKUP_DEST_ACCESS_KEY_ID" RCLONE_CONFIG_DEST_SECRET_ACCESS_KEY="$BACKUP_DEST_SECRET_ACCESS_KEY" RCLONE_CONFIG_DEST_NO_CHECK_BUCKET=true
[ -r "$BACKUP_AGE_KEY_FILE" ] || { echo "Chave privada não encontrada em BACKUP_AGE_KEY_FILE"; exit 2; }
if [ -z "${ENSAIO_LOGIN_EMAIL:-}" ]; then read -rp "E-mail de uma conta SUA (para provar o login no ambiente local): " ENSAIO_LOGIN_EMAIL; fi
if [ -z "${ENSAIO_LOGIN_SENHA:-}" ]; then read -rsp "Senha dessa conta (não aparece nem é gravada): " ENSAIO_LOGIN_SENHA; echo; fi
if [ -z "${ENSAIO_TAX_ID_KEY+x}" ]; then read -rsp "Chave tax_id_key guardada no seu gerenciador de senhas (não aparece nem é gravada): " ENSAIO_TAX_ID_KEY; echo; fi
export ENSAIO_LOGIN_EMAIL ENSAIO_LOGIN_SENHA ENSAIO_TAX_ID_KEY
umask 077; t="$(mktemp -d)"; mkdir -p /tmp/pilha "$t/projeto"
limpar() { (cd "$t/projeto" && supabase stop --no-backup >/dev/null 2>&1) || true; rm -rf "$t"; echo "pilha destruída e arquivos decifrados apagados"; }
trap limpar EXIT
[ -d "$raiz/scripts/backup/node_modules/@aws-sdk" ] || npm ci --prefix "$raiz/scripts/backup" --omit=dev --ignore-scripts >/dev/null
(cd "$t/projeto" && supabase init --force >/dev/null && python3 "$raiz/scripts/homologacao/pilha_config.py" supabase/config.toml && GITHUB_ENV="$t/pilha.env" bash "$raiz/scripts/homologacao/pilha_subir.sh")
set -a; . "$t/pilha.env"; set +a
export RESTAURAR_DB_URL="$PILHA_DB_URL" RESTAURAR_S3_ENDPOINT="$PILHA_S3_URL" RESTAURAR_S3_ACCESS_KEY_ID="$PILHA_S3_KEY" RESTAURAR_S3_SECRET_ACCESS_KEY="$PILHA_S3_SECRET" RESTAURAR_S3_REGION="$PILHA_S3_REGION"
export RESTAURAR_API_URL="$PILHA_API_URL" RESTAURAR_ANON_KEY="$PILHA_ANON_KEY" ENSAIO_DIR="$t/dados"
r=0; node "$raiz/scripts/backup/ensaio_restauracao.mjs" || r=$?
saida="$PWD/relatorio-ensaio-$(date -u +%Y%m%d-%H%M).json"; [ -f "$t/dados/relatorio.json" ] && cp "$t/dados/relatorio.json" "$saida" && echo "evidência: $saida"
exit "$r"
