# API de la démonstration en ligne (Fly.io). Contexte de construction : la racine du dépôt (deploy/deployer-api.sh).
FROM node:22-bookworm-slim AS construction
WORKDIR /src
COPY package.json package-lock.json ./
COPY app/api/package.json app/api/
COPY app/web/package.json app/web/
RUN npm ci -w app/api
COPY app/api/tsconfig.json app/api/
COPY app/api/src app/api/src
RUN npm run build -w app/api

FROM node:22-bookworm-slim AS dependances
WORKDIR /src
COPY package.json package-lock.json ./
COPY app/api/package.json app/api/
COPY app/web/package.json app/web/
RUN npm ci -w app/api --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=dependances /src ./
COPY --from=construction /src/app/api/dist app/api/dist
COPY deploy/documents-demo /opt/beko/documents-demo
COPY deploy/api/demarrer.sh /opt/beko/demarrer.sh
WORKDIR /app/app/api
CMD ["sh", "/opt/beko/demarrer.sh"]
