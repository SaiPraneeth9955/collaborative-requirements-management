FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-fund

FROM dependencies AS build
COPY . .
ARG NEXT_PUBLIC_CRM_API=http://localhost:27491
ARG NEXT_PUBLIC_CRM_SECONDARY_API=
ENV NEXT_PUBLIC_CRM_API=$NEXT_PUBLIC_CRM_API NEXT_PUBLIC_CRM_SECONDARY_API=$NEXT_PUBLIC_CRM_SECONDARY_API NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM dependencies AS gateway
COPY server ./server
COPY shared ./shared
COPY tsconfig.json ./tsconfig.json
ENV NODE_ENV=production CRM_BIND_HOST=0.0.0.0
USER node
CMD ["node", "--import", "tsx", "server/index.ts"]

FROM build AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
USER node
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]

