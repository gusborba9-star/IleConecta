#!/bin/sh
# Baixa o GoTrue (login real) e o PostgREST (API real) usados pela bancada das jornadas, em versão fixa e com a impressão conferida.
set -e
D=${JORNADA_BIN:-/tmp/jornada-bin}; mkdir -p "$D"; cd "$D"
pega() { [ -f "$1" ] || curl -fsSL -o "$1" "$2"; echo "$3  $1" | sha256sum -c - >/dev/null || { echo "impressão diferente: $1"; rm -f "$1"; exit 1; }; }
pega postgrest.tar.xz https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz 9f71269e61ac3a940281e93ff415760f5957e430e475ba4c3889f3ede7d5527c
pega auth.tar.gz https://github.com/supabase/auth/releases/download/v2.170.0/auth-v2.170.0-x86.tar.gz faa06df14e1e894420d2ff6f697e2f09669e53aebe21d53196f2eb205ca19d8f
tar xf postgrest.tar.xz; tar xzf auth.tar.gz; echo "$D"
