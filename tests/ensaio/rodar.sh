#!/usr/bin/env bash
# Sobe a bancada, roda o ensaio financeiro e desmonta. Uso: bash tests/ensaio/rodar.sh [--conferir | --aleatorio [semente] [passos]]
# Com ENSAIO_STRIPE=real e STRIPE_TEST_SECRET, usa o Stripe de TESTE verdadeiro. A chave só chega ao intermediário (dentro da bancada): o roteiro roda sem ela.
set -euo pipefail
cd "$(dirname "$0")/../.."; case "${1:-}" in ""|--conferir) ;; --aleatorio) [ "${ENSAIO_STRIPE:-}" != real ] || { echo "o teste aleatório só roda no simulador"; exit 2; } ;; *) echo "opção desconhecida: $1"; exit 2 ;; esac
if [ "${1:-}" = --conferir ]; then export ENSAIO_SO_LEITURA=1; fi # a trava fica no intermediário: qualquer escrita encerra tudo
LOG="${RUNNER_TEMP:-/tmp}/ensaio-bancada.log"; node tests/jornadas/pilha.mjs ensaio > "$LOG" 2>&1 & P=$!
trap 'kill $P 2>/dev/null || true; wait $P 2>/dev/null || true' EXIT
unset STRIPE_TEST_SECRET
for _ in $(seq 1 180); do grep -q "BANCADA PRONTA" "$LOG" && break; kill -0 $P 2>/dev/null || { echo "a bancada não subiu"; tail -20 "$LOG"; exit 1; }; sleep 1; done
grep -q "BANCADA PRONTA" "$LOG" || { echo "a bancada demorou demais"; exit 1; }
R=0; if [ "${1:-}" = --aleatorio ]; then node tests/ensaio/dinheiro_aleatorio.mjs "${2:-1}" "${3:-260}" || R=$?; else node scripts/stripe/ensaio_financeiro.mjs ${1:-} || R=$?; fi
if [ "$R" -ne 0 ]; then echo "--- registro da bancada"; grep -E "ensaio\]|payments\]|ABORTADO" "$LOG" | tail -30 || true; fi
exit "$R"
