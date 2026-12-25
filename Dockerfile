# ==============================================================================
# Stage 1: Build (Frontend PWA + Backend Fastify)
# ==============================================================================
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Dependências de sistema apenas para eventual fallback de compilação nativa
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json drizzle.config.ts tsup.config.ts ./
COPY shared ./shared
COPY server ./server
COPY client ./client

ARG APP_COMMIT=unknown
ARG GIT_BRANCH=main
ENV APP_COMMIT=$APP_COMMIT
ENV GIT_BRANCH=$GIT_BRANCH

RUN npm run build

# ==============================================================================
# Stage 2: Dependências de Produção Enxutas
# ==============================================================================
FROM node:22-bookworm-slim AS prod-deps

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

# ==============================================================================
# Stage 3: Runtime Seguro (Non-Root)
# ==============================================================================
FROM node:22-bookworm-slim AS runner

RUN apt-get update && apt-get install -y --no-install-recommends tzdata \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATABASE_PATH=/app/data/aurum.db
ENV TZ=America/Sao_Paulo

WORKDIR /app

# Cria usuário non-root dedicado
RUN groupadd --system --gid 1001 aurum \
  && useradd --system --uid 1001 --gid aurum --home /app aurum \
  && mkdir -p /app/data \
  && chown -R aurum:aurum /app

COPY --from=prod-deps --chown=aurum:aurum /app/node_modules ./node_modules
COPY --from=builder --chown=aurum:aurum /app/package.json ./package.json
COPY --from=builder --chown=aurum:aurum /app/dist ./dist

USER aurum

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "dist/server/index.js"]
