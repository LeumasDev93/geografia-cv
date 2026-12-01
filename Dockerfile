# Middleware geografia-cv (servidor autónomo). Coolify: build pack Dockerfile, porta 4100.
FROM node:22-slim AS build
WORKDIR /app
COPY package*.json tsconfig.json ./
COPY src ./src
COPY dados ./dados
# O Coolify passa NODE_ENV=production no build: sem --include=dev faltava o TypeScript
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund && npm run build

FROM node:22-slim
ENV NODE_ENV=production PORT=4100
WORKDIR /app
COPY package*.json ./
# --ignore-scripts: o "prepare" (tsc) não corre aqui; o código já vem compilado do build
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --from=build /app/dist ./dist
COPY dados ./dados
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+(process.env.PREFIXO||'/geografia')+'/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Com DATABASE_URL: cria a tabela se faltar (e carrega o dump oficial se estiver vazia); depois arranca
CMD ["sh", "-c", "if [ -n \"$DATABASE_URL\" ]; then node dist/migrar.js || exit 1; fi; exec node dist/servidor.js"]
