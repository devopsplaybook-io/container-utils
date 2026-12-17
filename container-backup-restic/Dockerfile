# BUILD
FROM node:22-alpine AS builder

WORKDIR /opt/app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.spec.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# RUN
FROM node:22-alpine

RUN apk add --no-cache bash ca-certificates jq restic

WORKDIR /opt/app

COPY --from=builder /opt/app/node_modules ./node_modules
COPY --from=builder /opt/app/dist ./dist
COPY package.json ./package.json
COPY container-backup-restic.sh /usr/local/bin/container-backup-restic
RUN chmod +x /usr/local/bin/container-backup-restic

ENV NODE_ENV=production

ENTRYPOINT ["node", "/opt/app/dist/App.js"]
