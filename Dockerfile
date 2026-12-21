FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS node

FROM mcr.microsoft.com/playwright:v1.60.0-noble@sha256:9bd26ad900bb5e0f4dee75839e957a89ae89c2b7ab1e76050e559790e946b948 AS build
COPY --from=node /usr/local/bin/node /usr/bin/node
RUN test "$(node -v)" = "v24.24.0"

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json vitest.config.ts .nvmrc ./
COPY src ./src
COPY tests ./tests
COPY .github/workflows/ .github/workflows/
COPY .cursor/skills/verify-pirate-radio/verify.sh .cursor/skills/verify-pirate-radio/verify.sh
COPY scripts/dev/*.sh ./scripts/dev/
COPY scripts/dev/seed.mjs scripts/dev/harvest.mjs scripts/dev/harvest.d.mts scripts/dev/local-oidc.mjs ./scripts/dev/
COPY scripts/dev/seed-assets/audio ./scripts/dev/seed-assets/audio
COPY scripts/dev/seed-assets/images ./scripts/dev/seed-assets/images
COPY scripts/parsers ./scripts/parsers
COPY scripts/ci ./scripts/ci
RUN npm test && npm run build

FROM mcr.microsoft.com/playwright:v1.60.0-noble@sha256:9bd26ad900bb5e0f4dee75839e957a89ae89c2b7ab1e76050e559790e946b948
COPY --from=node /usr/local/bin/node /usr/bin/node
RUN test "$(node -v)" = "v24.24.0"

ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY README.md ./

EXPOSE 8123
CMD ["node", "dist/src/cli.js", "serve"]
