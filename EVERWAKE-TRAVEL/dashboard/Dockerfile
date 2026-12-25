# Everwake Travel dashboard — one small container. Nothing secret goes into the image: every key is read when it starts.
# The first account: docker compose exec dashboard node scripts/create-user.mjs yourname "Your Name" --platform
#   docker build -t everwake-travel . && docker run -p 3400:3400 --env-file .env everwake-travel
FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 STANDALONE=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3400 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/scripts/create-user.mjs ./scripts/create-user.mjs
USER node
EXPOSE 3400
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- "http://127.0.0.1:3400/api/health?only=dashboard" || exit 1
CMD ["node", "server.js"]
