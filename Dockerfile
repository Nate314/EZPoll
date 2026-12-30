# syntax=docker/dockerfile:1

# --- Stage 1: type-check and build the client ---
FROM node:22-alpine AS build
WORKDIR /app
# Dependencies first, so the layer is cached until package*.json changes
COPY package.json package-lock.json ./
COPY vendor ./vendor
RUN npm ci
COPY . .
# 1 only for a copy on your own computer: anybody can then sign in as anybody
ARG LOCAL_SIGN_IN=
RUN npm run build

# --- Stage 2: run the server ---
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Pull in OS security fixes released after the base image was built
RUN apk upgrade --no-cache
COPY package.json package-lock.json ./
COPY vendor/nathangawith-users-[0-9]*.tgz ./vendor/
RUN npm ci --omit=dev && npm cache clean --force
# The pretend sign-in is in no other image
ARG LOCAL_SIGN_IN=
RUN --mount=type=bind,from=build,source=/app/node_modules/@nathangawith,target=/packages \
  if [ "$LOCAL_SIGN_IN" = 1 ]; then cp -r /packages/users-local node_modules/@nathangawith/; fi
# Node runs the TypeScript sources directly, so there is no server build step
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist

EXPOSE 3000
# Polls are kept here (see the volume in docker-compose.yml); the node user must be able to write it
RUN mkdir -p data && chown node:node data
USER node
CMD ["node", "server/server.ts"]
