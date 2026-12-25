FROM node:22-alpine
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install --omit=dev
COPY src ./src
ENV HOST=0.0.0.0
ENV PORT=8787
EXPOSE 8787
CMD ["npx", "tsx", "src/server.ts"]
