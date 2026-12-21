FROM node:24-bookworm-slim AS dependencies
WORKDIR /uno/app
COPY app/package.json app/pnpm-lock.yaml ./
RUN npm install -g pnpm@11.0.0 --ignore-scripts && pnpm install --frozen-lockfile --ignore-scripts --prod

FROM node:24-bookworm-slim
WORKDIR /uno/app
ENV NODE_ENV=production
COPY --from=dependencies /uno/app/node_modules ./node_modules
COPY app/package.json app/schema.sql app/team.sql app/shop.sql app/whatsapp.sql app/reporting.sql app/mcp.sql ./
COPY app/src ./src
COPY app/public ./public
COPY runtime/public/embed.js /uno/runtime/public/embed.js
USER node
EXPOSE 4180
CMD ["node","src/main.ts"]
