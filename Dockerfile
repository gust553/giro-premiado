# Imagem para publicar o Giro Premiado (Railway, Render, VPS ou qualquer lugar com Docker)
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
# o banco de dados fica num disco permanente montado em /data
ENV DB_PATH=/data/giro.db
RUN mkdir -p /data
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
