#!/bin/sh

set -eu

app_name=refusion

test_backend() {
  echo "testing backend"
  (cd backend && go test ./...)
}

test_frontend() {
  echo "testing frontend"
  (
    cd frontend
    pnpm install --frozen-lockfile --prefer-offline
    pnpm run typecheck
    pnpm run test
    pnpm run check:i18n
  )
}

test_all() {
  test_backend
  test_frontend
}

build_frontend() {
  echo "building frontend"

  (
    cd frontend
    pnpm install --frozen-lockfile --prefer-offline
    pnpm run build
  )

  echo "syncing frontend build artifacts for backend embed"
  rm -rf backend/internal/web/dist
  mkdir -p backend/internal/web/dist
  cp -R frontend/dist/. backend/internal/web/dist/
  printf '%s\n' "This file keeps the embedded dist directory in version control." > backend/internal/web/dist/.keep
}

build_backend() {
  target_os=${1:-$(go env GOOS)}
  target_arch=${2:-$(go env GOARCH)}
  root=$(pwd)
  output_path=${3:-"${root}/build/${app_name}"}

  case "$output_path" in
  /*) ;;
  *) output_path="${root}/${output_path#./}" ;;
  esac

  if [ ! -f backend/internal/web/dist/index.html ]; then
    echo "frontend build artifacts not found for embed"
    echo "run ./scripts.sh build-frontend before building backend"
    exit 1
  fi

  backend_version=$(git describe --tags --always --dirty 2>/dev/null || echo dev)

  echo "building backend for OS: ${target_os}, Arch: ${target_arch}, Output: ${output_path}, Version: ${backend_version}"

  mkdir -p "$(dirname "$output_path")"
  (
    cd backend
    CGO_ENABLED=0 GOOS=${target_os} GOARCH=${target_arch} go build \
      -trimpath \
      -ldflags "-X main.version=${backend_version} -extldflags \"-static\"" \
      -o "$output_path" \
      ./cmd/fusion
  )
}

build() {
  test_backend
  build_frontend
  build_backend
}

usage() {
  cat <<'EOF'
Usage: ./scripts.sh <command>

Commands:
  test                     Run backend and frontend tests
  test-backend             Run backend tests
  test-frontend            Run frontend typecheck, tests, and i18n check
  build-frontend           Build frontend bundle
  build-backend [os] [arch] [output]
                           Build backend binary
  build                    Run backend tests and build all
EOF
}

case "${1:-}" in
"test")
  test_all
  ;;
"test-backend")
  test_backend
  ;;
"test-frontend")
  test_frontend
  ;;
"build-frontend")
  build_frontend
  ;;
"build-backend")
  build_backend "${2:-}" "${3:-}" "${4:-}"
  ;;
"build")
  build
  ;;
*)
  usage
  exit 1
  ;;
esac
