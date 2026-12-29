# Copyright (c) 2026 Kyrylo Savytskyi
# SPDX-License-Identifier: MIT

# Static playground image. The npm package does not use this file.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:gallery

FROM nginx:stable-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist-gallery /usr/share/nginx/html
EXPOSE 80
