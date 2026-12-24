#!/bin/sh
# Sobe o PostgreSQL 16 local de validação (porta 5544). Idempotente; cria o diretório de dados se não existir (primeira vez ou CI).
# Só escuta em 127.0.0.1, sem senha e sem durabilidade: banco DESCARTÁVEL, nunca para dado real.
D=/var/tmp/pgd; B=/usr/lib/postgresql/16/bin
como() { if [ "$(id -u)" = 0 ]; then su postgres -c "$1"; else sudo su postgres -c "$1"; fi; }
[ -x "$B/pg_ctl" ] || { echo "PostgreSQL 16 não instalado ($B)"; exit 1; }
como "test -f $D/PG_VERSION" || como "$B/initdb -D $D -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null" || exit 1
como "$B/pg_ctl -D $D status" >/dev/null 2>&1 && { echo "já está de pé"; exit 0; }
como "$B/pg_ctl -D $D -o '-p 5544 -k /var/tmp -c listen_addresses=127.0.0.1 -c fsync=off -c max_connections=200' -l /var/tmp/pg.log start" >/dev/null && echo "ok"
