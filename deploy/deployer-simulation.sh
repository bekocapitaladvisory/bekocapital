#!/usr/bin/env bash
# Construit et déploie le service de calcul Python sur Fly.io (application privée, jointe par l'API).
set -euo pipefail
RACINE="$(cd "$(dirname "$0")/.." && pwd)"
fly deploy "$RACINE/app/simulation" -a beko-capital-simulation --config "$RACINE/deploy/simulation/fly.toml" \
  --dockerfile "$RACINE/deploy/simulation/Dockerfile" --ha=false "$@"
