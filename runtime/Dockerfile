FROM node:24-bookworm-slim
WORKDIR /uno/runtime
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production
USER node
EXPOSE 8787
CMD ["node","src/server.ts"]
