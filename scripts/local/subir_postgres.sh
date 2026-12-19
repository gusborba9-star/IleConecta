#!/bin/sh
# Sobe o PostgreSQL local de validação (porta 5544). Idempotente. O processo não sobrevive a pausas do ambiente; os dados sim.
D=/var/tmp/pgd
[ -f "$D/PG_VERSION" ] || { echo "Diretório de dados ausente ($D): recrie com initdb"; exit 1; }
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D $D status" >/dev/null 2>&1 && { echo "já está de pé"; exit 0; }
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D $D -o '-p 5544 -k /var/tmp' -l /var/tmp/pg.log start" && sleep 2 && echo "ok"
