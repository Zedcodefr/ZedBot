# syntax=docker/dockerfile:1
# Image d'un bot du monorepo. Construite par : pnpm docker:build <bot>
#   docker build --build-arg BOT=example-bot -t zedboard/example-bot .

ARG NODE_VERSION=26
# FFmpeg statique (un seul binaire, ~100 Mo au lieu de ~600 Mo avec le paquet Debian)
ARG FFMPEG_VERSION=9.0.2
# FFmpeg sert à playSound (lecture de sons). --build-arg FFMPEG=false pour un bot sans audio
ARG FFMPEG=true

FROM mwader/static-ffmpeg:${FFMPEG_VERSION} AS ffmpeg-src

# Deux variantes, choisies par l'argument FFMPEG : avec ou sans le binaire
FROM node:${NODE_VERSION}-slim AS ffmpeg-true
COPY --from=ffmpeg-src /ffmpeg /out/ffmpeg

FROM node:${NODE_VERSION}-slim AS ffmpeg-false
RUN mkdir /out

FROM ffmpeg-${FFMPEG} AS ffmpeg

FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION=12.6.0
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN npm install -g --allow-scripts=pnpm pnpm@${PNPM_VERSION}
WORKDIR /app

# --- Installation des dépendances de production du bot uniquement
FROM base AS build
ARG BOT
RUN test -n "${BOT}" || (echo "BOT manquant : --build-arg BOT=<nom>" && exit 1)

# Téléchargement depuis le seul lockfile : couche mise en cache tant que les dépendances ne changent pas
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch --prod

COPY . .
RUN test -d "apps/${BOT}" || (echo "apps/${BOT} introuvable" && exit 1) \
 && find apps -mindepth 1 -maxdepth 1 ! -name "${BOT}" -exec rm -rf {} +
# Les packages internes restent en place (hors node_modules) : Node exécute leur TypeScript directement
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --prod --filter "@zedboard/${BOT}..."

# --- Image finale
FROM node:${NODE_VERSION}-slim
ARG BOT
COPY --from=ffmpeg /out/ /usr/local/bin/
ENV NODE_ENV=production \
    DATA_DIR=/data
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
USER node
WORKDIR /app/apps/${BOT}
# Variables (DISCORD_TOKEN…) fournies au lancement : docker run --env-file apps/<bot>/.env
CMD ["node", "src/index.ts"]
