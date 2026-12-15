FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:26-alpine
ENV NODE_ENV=production RAILS_ENV=production
WORKDIR /app
# Ruby + Rails only for `bundle exec rails db:migrate` / `db:seed`; the build tools are removed again
RUN apk add --no-cache ruby ruby-dev ruby-bundler tzdata mariadb-connector-c yaml
COPY Gemfile Gemfile.lock ./
RUN apk add --no-cache --virtual .build build-base mariadb-connector-c-dev yaml-dev \
 && bundle config set --local deployment true && bundle config set --local without development:test \
 && bundle install --jobs 4 && apk del .build
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY Rakefile ./
COPY bin ./bin
COPY config ./config
COPY db ./db
RUN mkdir -p tmp log && chown node tmp log
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
