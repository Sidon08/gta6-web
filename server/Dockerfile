FROM node:22-alpine

WORKDIR /app

COPY index.mjs ./
RUN mkdir -p /data

EXPOSE 3000

CMD ["node", "index.mjs"]
