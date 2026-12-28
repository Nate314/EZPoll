# syntax=docker/dockerfile:1

# --- Stage 1: type-check and build the client ---
FROM node:22-alpine AS build
WORKDIR /app
# Dependencies first, so the layer is cached until package*.json changes
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# --- Stage 2: run the server ---
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Pull in OS security fixes released after the base image was built
RUN apk upgrade --no-cache
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
# Node runs the TypeScript sources directly, so there is no server build step
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist

EXPOSE 3000
# Polls are kept here (see the volume in docker-compose.yml); the node user must be able to write it
RUN mkdir -p data && chown node:node data
USER node
CMD ["node", "server/server.ts"]
