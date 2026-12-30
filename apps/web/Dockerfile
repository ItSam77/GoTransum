FROM node:22-alpine AS deps
WORKDIR /app
ENV NODE_OPTIONS="--dns-result-order=ipv4first"
COPY apps/web/package.json apps/web/package-lock.json* ./
RUN npm install

FROM node:22-alpine AS builder
WORKDIR /app
ENV NODE_OPTIONS="--dns-result-order=ipv4first"
COPY --from=deps /app/node_modules ./node_modules
COPY apps/web ./
ARG ROUTING_API_URL=http://routing-rs:8080
ENV ROUTING_API_URL=${ROUTING_API_URL}
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NODE_OPTIONS="--dns-result-order=ipv4first"

RUN addgroup -S nodejs && adduser -S nextjs -G nodejs

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]

