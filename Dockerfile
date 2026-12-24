FROM node:24-bookworm-slim AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src src
COPY generated/blasto/program.wasm generated/blasto/program.wasm
COPY scripts/blasto-docker.mjs src/blasto-program.ts
# The MySQL driver is CommonJS and needs require for Node built-ins.
RUN npx --yes esbuild@0.25.12 src/server.ts --bundle --loader:.svg=text --loader:.wasm=binary --platform=node --target=node24 --format=esm --minify --legal-comments=none \
    --banner:js='import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' --outfile=/build/server.mjs

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client ca-certificates \
    && rm -rf /var/lib/apt/lists/* && mkdir /data && chown node:node /data
WORKDIR /data
COPY --from=build /build/server.mjs /app/server.mjs
USER node
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
CMD ["node", "/app/server.mjs"]
