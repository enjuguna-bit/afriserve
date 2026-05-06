# Static Afriserve monitor portal image for Docker-based deployments.
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

ARG MONITOR_API_BASE_URL=/api
ARG MONITOR_APP_ENV=production
ARG MONITOR_DEFAULT_TENANT_ID=default
ARG MONITOR_BASE_PATH=/

ENV VITE_API_BASE_URL=${MONITOR_API_BASE_URL}
ENV VITE_APP_ENV=${MONITOR_APP_ENV}
ENV VITE_DEFAULT_TENANT_ID=${MONITOR_DEFAULT_TENANT_ID}
ENV VITE_BASE_PATH=${MONITOR_BASE_PATH}

RUN npm run build

FROM nginx:1.27-alpine AS production

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
