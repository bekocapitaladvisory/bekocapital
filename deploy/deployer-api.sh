#!/usr/bin/env bash
# Construit et déploie l'API sur Fly.io depuis la racine du dépôt.
set -euo pipefail
cd "$(dirname "$0")/.."
fly deploy . --config deploy/api/fly.toml --dockerfile deploy/api/Dockerfile "$@"
