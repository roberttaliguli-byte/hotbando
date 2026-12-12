#!/usr/bin/env bash
set -euo pipefail

# Build and deploy the HotBando production Docker Compose stack while baking the
# exact checked-out Git revision into HOTBANDO_SOURCE_COMMIT so zero-touch
# provisioning packages remain traceable inside images that exclude .git/.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

SOURCE_COMMIT="${HOTBANDO_SOURCE_COMMIT:-$(git rev-parse HEAD)}"
if ! [[ "${SOURCE_COMMIT}" =~ ^[a-fA-F0-9]{40}$ ]]; then
  echo "ERROR: Expected 40-character commit SHA, got '${SOURCE_COMMIT}'" >&2
  exit 1
fi

export HOTBANDO_SOURCE_COMMIT="${SOURCE_COMMIT}"
echo "Building HotBando app image with HOTBANDO_SOURCE_COMMIT=${HOTBANDO_SOURCE_COMMIT}"
docker compose -f docker-compose.prod.yml build --build-arg HOTBANDO_SOURCE_COMMIT="${HOTBANDO_SOURCE_COMMIT}" app
docker compose -f docker-compose.prod.yml up -d
