# Both build stages run on the build platform: the frontend is
# platform-neutral and Go cross-compiles, so only the final stage needs QEMU.
FROM --platform=$BUILDPLATFORM node:24-alpine AS frontend
ARG APP_VERSION
WORKDIR /src/frontend
RUN corepack enable
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
RUN APP_VERSION=${APP_VERSION} pnpm run build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS backend
ARG TARGETOS
ARG TARGETARCH
ARG APP_VERSION=dev
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
COPY --from=frontend /src/frontend/dist/ ./internal/web/dist/
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build \
      -trimpath \
      -ldflags "-X main.version=${APP_VERSION} -extldflags \"-static\"" \
      -o /out/refusion \
      ./cmd/fusion

FROM alpine:3.24.3
LABEL org.opencontainers.image.source="https://github.com/nicnic-cc/refusion"

RUN apk add --no-cache su-exec && \
    addgroup -S -g 1000 fusion && adduser -S -D -H -h /fusion -G fusion -u 1000 fusion && \
    mkdir -p /data && chown -R fusion:fusion /data

WORKDIR /fusion
COPY --from=backend --chown=fusion:fusion --chmod=755 /out/refusion ./refusion
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
EXPOSE 8080
VOLUME ["/data"]
ENV DB="/data/fusion.db"
HEALTHCHECK --interval=10s --timeout=3s --start-period=2s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/auth/methods || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD [ "./refusion" ]
