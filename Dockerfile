FROM node:26.12.1-bookworm-slim@sha256:88e480776c6149ff1d098cd304f44bf18057fb5d284a3329b78162d29821e28c AS build
WORKDIR /src
RUN npm install --global pnpm@12.26.0 --allow-scripts=pnpm --no-audit --no-fund
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig*.json LICENSE README.md server.json ./
COPY packages/ packages/
COPY apps/ apps/
COPY scripts/ scripts/
COPY branding/ branding/
COPY samples/ samples/
COPY docs/art-knowledge/ docs/art-knowledge/
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm pack:local

FROM node:26.12.1-bookworm-slim@sha256:88e480776c6149ff1d098cd304f44bf18057fb5d284a3329b78162d29821e28c
COPY --from=build /src/dottery-*.tgz /tmp/
RUN npm install --global --ignore-scripts --no-audit --no-fund /tmp/dottery-*.tgz \
    && rm /tmp/dottery-*.tgz \
    && mkdir -p /projects /home/node/.config/dottery /home/node/Dottery/inbox \
    && chown -R node:node /projects /home/node/.config/dottery /home/node/Dottery
ENV HOME=/home/node
USER node
WORKDIR /projects
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:7433/api/projects',{signal:AbortSignal.timeout(2000)}).then(r=>{if(r.status!==401)process.exit(1)}).catch(()=>process.exit(1))"]
ENTRYPOINT ["dottery"]
CMD ["serve", "--headless", "--sample"]
