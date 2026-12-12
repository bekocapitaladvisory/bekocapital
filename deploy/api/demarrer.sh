#!/bin/sh
# Prépare le volume (fichiers de démonstration vers lesquels pointent les documents anonymisés), puis lance l'API.
set -eu
mkdir -p "$DOCUMENTS_RACINE/demo" "$MAIL_DOSSIER"
for f in /opt/beko/documents-demo/*; do
  [ -e "$DOCUMENTS_RACINE/demo/$(basename "$f")" ] || cp "$f" "$DOCUMENTS_RACINE/demo/"
done
exec node dist/server.js
