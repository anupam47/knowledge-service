# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS base

WORKDIR /app
RUN chown node:node /app

USER node

EXPOSE 5002

FROM base AS dev-dependencies

COPY --chown=node:node package.json package-lock.json ./

RUN npm ci --include=dev

FROM dev-dependencies AS development

ENV NODE_ENV=development
ENV HOST=0.0.0.0
ENV PORT=5002

COPY --chown=node:node tsconfig.json tsconfig.test.json ./
COPY --chown=node:node vitest.config.ts eslint.config.mjs ./
COPY --chown=node:node .prettierrc.json .prettierignore ./
COPY --chown=node:node src ./src
COPY --chown=node:node tests ./tests
COPY --chown=node:node scripts ./scripts

CMD ["./node_modules/.bin/tsx", "watch", "src/server.ts"]

FROM dev-dependencies AS build

COPY --chown=node:node tsconfig.json ./
COPY --chown=node:node src ./src

RUN npm run build

FROM base AS production-dependencies

COPY --chown=node:node package.json package-lock.json ./

RUN npm ci --omit=dev && npm cache clean --force

FROM base AS production

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=5002

COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/health',{signal:AbortSignal.timeout(4000)}).then(async(r)=>{await r.text();process.exit(r.ok?0:1)}).catch(()=>process.exit(1))"]

CMD ["node", "dist/server.js"]
