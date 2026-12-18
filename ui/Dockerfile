# Contexte de build : la racine du dépôt (les contrats d'API sont publiés avec le site).
FROM node:22-alpine AS build
WORKDIR /app
COPY ui/package.json ui/package-lock.json ./
RUN npm ci
COPY ui/ .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY ui/nginx.conf /etc/nginx/conf.d/default.conf
COPY contracts /usr/share/nginx/html/contracts
COPY services/catalog-service/src/main/resources/graphql/catalog.graphqls /usr/share/nginx/html/contracts/schema.graphqls
COPY --from=build /app/dist /usr/share/nginx/html
