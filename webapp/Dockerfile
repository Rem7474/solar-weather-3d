FROM node:22-alpine
RUN apk add --no-cache python3
WORKDIR /srv
COPY core ./core
COPY app ./app
COPY terrain ./terrain
COPY webapp ./webapp
COPY package.json ./
ENV PORT=8080 DATA_DIR=/data
VOLUME /data
EXPOSE 8080
CMD ["node", "webapp/server.js"]
