# Build context: repository root (see docker-compose.yml).
FROM node:22-alpine AS build
WORKDIR /app

COPY voucher-module/package.json voucher-module/package-lock.json ./voucher-module/
RUN cd voucher-module && npm ci --no-audit --no-fund

COPY voucher-module ./voucher-module
RUN cd voucher-module && npm run build && npm prune --omit=dev

COPY host-app/package.json host-app/package-lock.json ./host-app/
RUN cd host-app && npm ci --no-audit --no-fund

COPY host-app ./host-app
RUN cd host-app && npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/voucher-module ./voucher-module
COPY --from=build /app/host-app/package.json ./host-app/package.json
COPY --from=build /app/host-app/node_modules ./host-app/node_modules
COPY --from=build /app/host-app/dist ./host-app/dist
COPY host-app/entrypoint.sh ./host-app/entrypoint.sh
RUN chmod +x ./host-app/entrypoint.sh
WORKDIR /app/host-app
EXPOSE 4000
CMD ["sh", "./entrypoint.sh"]
