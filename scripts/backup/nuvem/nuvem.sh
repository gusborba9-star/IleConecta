#!/bin/bash
# Restauração de prova na NUVEM, num executor descartável (VM nova por job). Cada fase é um passo separado do workflow, com os segredos só da fase:
#   preparar   sem segredos   usuário isolado, contêineres sem saída para a internet, Supabase local
#   baixar     só leitura     traz a cópia ainda CIFRADA
#   isolar     sem segredos   prova, por tentativa, que nem o processo da restauração nem os contêineres alcançam a internet (inclusive DNS e metadados da VM)
#   restaurar  chave privada  só aqui algo é decifrado: usuário sem rede, sem sudo, sem Docker, segredos em memória
#   destruir   sem segredos   pilha, volumes, chaves e textos decifrados; confere que nada sobrou
# O log é público: só PASS/FAIL sem números nem nomes. O relatório completo vai cifrado em trânsito para o bucket privado de evidências (evidencia.mjs).
set -euo pipefail
W=/opt/ensaio; SEG=/dev/shm/ensaio-seg; U=isolado; raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
diz() { echo "[nuvem] $*"; }
sem_rede() { # executa como o usuário isolado: cgroup sem rede (só loopback), sem privilégio novo, sem ver Docker, DNS do sistema nem as pastas do executor
  sudo systemd-run --quiet --wait --pipe --collect -p User=$U -p IPAddressDeny=any -p IPAddressAllow=localhost -p NoNewPrivileges=yes -p PrivateTmp=yes -p ProtectSystem=strict -p ProtectHome=yes \
    -p "InaccessiblePaths=-/run/docker.sock -/run/containerd -/run/systemd/resolve -/run/dbus" -p "ReadWritePaths=$W/dados $SEG" -p LimitCORE=0 -p WorkingDirectory=$W "$@"; }
case "${1:?fase}" in
preparar)
  [ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || { echo "::error::só roda em executor hospedado e descartável do GitHub"; exit 1; }
  sudo swapoff -a || true
  sudo useradd --system --shell /usr/sbin/nologin --home-dir /nonexistent $U
  sudo install -d -o root -g root -m 755 $W; sudo install -d -o "$USER" -m 755 $W/espelho $W/publico; sudo install -d -o $U -m 700 $W/dados $SEG
  sudo cp -r "$raiz/scripts" $W/scripts; sudo install -m 755 "$(command -v node)" $W/node
  IF=$(ip route show default | awk '{print $5; exit}')
  # contêineres: DNS externo apontado para o nada e nenhum pacote saindo pela placa de rede
  sudo python3 - <<'P'
import json, os
p = "/etc/docker/daemon.json"; d = json.load(open(p)) if os.path.exists(p) else {}
d["dns"] = ["192.0.2.1"]; json.dump(d, open(p, "w"))
P
  sudo systemctl restart docker
  for t in iptables ip6tables; do sudo $t -I DOCKER-USER -o "$IF" -j DROP 2>/dev/null || sudo $t -I FORWARD -o "$IF" -j DROP; done
  # processo da restauração: só loopback, e nem o DNS local
  for t in iptables ip6tables; do sudo $t -I OUTPUT -m owner --uid-owner $U ! -o lo -j REJECT; for x in udp tcp; do sudo $t -I OUTPUT -m owner --uid-owner $U -p $x --dport 53 -j REJECT; done; done
  mkdir -p /tmp/pilha /tmp/pilha-nuvem; cd /tmp/pilha-nuvem; supabase init --force >/dev/null; python3 "$raiz/scripts/homologacao/pilha_config.py" supabase/config.toml
  : > /tmp/pilha-nuvem/env; GITHUB_ENV=/tmp/pilha-nuvem/env bash "$raiz/scripts/homologacao/pilha_subir.sh" > /tmp/pilha-nuvem/subida.log 2>&1 || { tail -5 /tmp/pilha-nuvem/subida.log; exit 1; }
  diz "Supabase local no ar, vazio" ;;
baixar)
  BACKUP_ESPELHO_DIR=$W/espelho BACKUP_SELO_SAIDA=$W/publico/selo.json NUVEM_LOG_PUBLICO=true node "$raiz/scripts/backup/nuvem/baixar_copia.mjs" ;;
isolar)
  . /tmp/pilha-nuvem/env; bad=0
  passa() { echo "PASS [B9] $1"; echo "$1" >> $W/publico/isolamento.txt; }; falha() { echo "FAIL [B9] $1"; bad=1; }
  curl -s -o /dev/null -m 10 https://github.com || { echo "::error::sem referência: o próprio executor está sem rede, o teste de isolamento não provaria nada"; exit 1; }
  for alvo in https://filsjhnfrpnqukedlkhf.supabase.co https://api.stripe.com https://api.resend.com https://github.com https://1.1.1.1 http://169.254.169.254; do
    if sem_rede /usr/bin/curl -s -o /dev/null -m 6 "$alvo" 2>/dev/null; then falha "processo da restauração alcançou ${alvo#*//}"; else passa "processo da restauração não alcança ${alvo#*//}"; fi; done
  if sem_rede /usr/bin/getent hosts github.com >/dev/null 2>&1; then falha "processo da restauração resolve nomes"; else passa "processo da restauração não resolve nomes externos"; fi
  sem_rede /usr/bin/curl -s -o /dev/null -m 6 "$PILHA_API_URL/auth/v1/health" && passa "o Supabase local continua acessível a ele" || falha "o Supabase local ficou inacessível"
  if sem_rede /usr/bin/sudo -n true 2>/dev/null; then falha "tem sudo"; else passa "não tem sudo"; fi
  if sem_rede /usr/bin/docker ps >/dev/null 2>&1; then falha "controla o Docker"; else passa "não controla o Docker"; fi
  if sem_rede /usr/bin/ls "$HOME" >/dev/null 2>&1; then falha "lê as pastas do executor"; else passa "não lê as pastas do executor"; fi
  for c in $(docker ps --format '{{.Names}}'); do docker exec "$c" sh -c 'command -v bash' >/dev/null 2>&1 || continue
    for d in 1.1.1.1/443 169.254.169.254/80 168.63.129.16/80; do if docker exec "$c" bash -c "timeout 5 bash -c '</dev/tcp/$d'" 2>/dev/null; then falha "contêiner $c alcançou $d"; bad=1; fi; done
    if docker exec "$c" timeout 6 getent hosts filsjhnfrpnqukedlkhf.supabase.co >/dev/null 2>&1; then falha "contêiner $c resolve nomes externos"; fi; k=1; done
  [ "${k:-0}" = 1 ] && [ $bad = 0 ] && passa "contêineres sem internet, sem DNS externo e sem metadados da VM"; [ "${k:-0}" = 1 ] || falha "nenhum contêiner pôde ser testado"
  [ $bad = 0 ] && touch $W/publico/isolado.ok; exit $bad ;;
restaurar)
  [ -f $W/publico/isolado.ok ] || { echo "::error::isolamento não provado: nada é decifrado"; exit 1; }
  : "${BACKUP_AGE_KEY:?}"; . /tmp/pilha-nuvem/env; set +x
  printf '%s\n' "$BACKUP_AGE_KEY" | sudo -u $U tee $SEG/chave.txt >/dev/null
  { printf 'export BACKUP_ESPELHO_DIR=%q BACKUP_RCLONE_REMOTE=%q BACKUP_AGE_KEY_FILE=%q ENSAIO_DIR=%q ENSAIO_LOG_PUBLICO=true ENSAIO_LOGIN_TEMPORARIO=true\n' $W/espelho $W/espelho $SEG/chave.txt $SEG/aberto
    printf 'export ENSAIO_TAX_ID_KEY=%q ENSAIO_RPO_MAX_MIN=%q PATH=%q\n' "${ENSAIO_TAX_ID_KEY:-}" "${ENSAIO_RPO_MAX_MIN:-$(node --input-type=module -e "import { LIMITE_MIN } from '$raiz/infra/vigia/ritmo.js'; console.log(LIMITE_MIN)")}" "$W:/usr/lib/postgresql/17/bin:/usr/bin:/bin"
    printf 'export RESTAURAR_DB_URL=%q RESTAURAR_API_URL=%q RESTAURAR_ANON_KEY=%q RESTAURAR_SERVICE_KEY=%q\n' "$PILHA_DB_URL" "$PILHA_API_URL" "$PILHA_ANON_KEY" "$PILHA_SERVICE_KEY"
    printf 'export RESTAURAR_S3_ENDPOINT=%q RESTAURAR_S3_ACCESS_KEY_ID=%q RESTAURAR_S3_SECRET_ACCESS_KEY=%q RESTAURAR_S3_REGION=%q\n' "$PILHA_S3_URL" "$PILHA_S3_KEY" "$PILHA_S3_SECRET" "$PILHA_S3_REGION"; } | sudo -u $U tee $SEG/env >/dev/null
  sudo -u $U chmod 600 $SEG/chave.txt $SEG/env
  r=0; sem_rede /bin/bash -c ". $SEG/env; exec $W/node $W/scripts/backup/ensaio_restauracao.mjs" || r=$?
  sudo cat $SEG/aberto/relatorio.json 2>/dev/null > $W/publico/relatorio.json || true
  exit $r ;;
destruir)
  (cd /tmp/pilha-nuvem 2>/dev/null && supabase stop --no-backup >/dev/null 2>&1) || true
  docker ps -aq | xargs -r docker rm -f >/dev/null 2>&1 || true; docker volume ls -q | xargs -r docker volume rm -f >/dev/null 2>&1 || true
  sudo pkill -9 -u $U 2>/dev/null || true; sudo find $SEG $W/dados -type f -exec shred -u {} + 2>/dev/null || true; sudo rm -rf $SEG $W/dados $W/espelho /tmp/pilha-nuvem /tmp/pilha/status.json
  if [ -z "$(docker ps -aq)$(docker volume ls -q)" ] && ! sudo test -e $SEG && ! sudo test -e $W/dados && ! sudo test -e $W/espelho; then echo "PASS [B9] ambiente destruído: sem contêineres, volumes, chaves ou dados"; touch $W/publico/destruido.ok; else echo "FAIL [B9] sobrou algo do ambiente"; exit 1; fi ;;
*) echo "fase desconhecida"; exit 2 ;;
esac
