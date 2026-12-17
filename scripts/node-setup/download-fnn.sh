#!/usr/bin/env sh
# Linux (and Docker image build) counterpart of download-fnn.ps1: fetches the official fnn
# v0.10.1 x86_64 Linux portable release, verifies the SHA-256 GitHub publishes, unpacks to
# node-data/bin/fnn-v0.10.1/ (git-ignored).   Usage: sh scripts/node-setup/download-fnn.sh
set -eu
VERSION=v0.10.1
ASSET="fnn_${VERSION}-x86_64-linux-portable.tar.gz"
SHA256=a60206ba5f7056ba939cb889c9468f9892f9279c4e735ff3cdd555a692586bd7
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
BIN_DIR="$ROOT/node-data/bin/fnn-$VERSION"
ARCHIVE="$ROOT/node-data/download/$ASSET"

[ -x "$BIN_DIR/fnn" ] && { echo "fnn already present in $BIN_DIR"; exit 0; }
mkdir -p "$BIN_DIR" "$(dirname "$ARCHIVE")"
[ -f "$ARCHIVE" ] || curl -fsSL -o "$ARCHIVE" "https://github.com/nervosnetwork/fiber/releases/download/$VERSION/$ASSET"
echo "$SHA256  $ARCHIVE" | sha256sum -c -
tar -xzf "$ARCHIVE" -C "$BIN_DIR"
FNN=$(find "$BIN_DIR" -type f -name fnn | head -n 1)
[ -n "$FNN" ] || { echo "fnn not found in $ASSET" >&2; exit 1; }
[ "$(dirname "$FNN")" = "$BIN_DIR" ] || mv "$(dirname "$FNN")"/* "$BIN_DIR"/
chmod +x "$BIN_DIR/fnn"
echo "fnn installed at $BIN_DIR/fnn"
