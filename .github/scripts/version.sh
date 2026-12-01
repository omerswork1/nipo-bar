#!/usr/bin/env bash
# Works out the version, tags and labels for one service's image and writes them to $GITHUB_OUTPUT.
#   usage: version.sh <service>        (needs the full git history)
#
# <service>/VERSION holds MAJOR.MINOR (edit it to start a new line, e.g. 1.0 -> 1.1).
# PATCH is automatic: the number of commits that touched the service since VERSION last changed.
set -euo pipefail

svc="$1"
base="$(tr -d '[:space:]' < "$svc/VERSION")"
[[ "$base" =~ ^[0-9]+\.[0-9]+$ ]] || { echo "::error::$svc/VERSION must look like 1.0, got '$base'"; exit 1; }

since="$(git log -1 --format=%H -- "$svc/VERSION")"
version="$base.$(git rev-list --count "$since..HEAD" -- "$svc")"   # e.g. 1.0.7

# 1.2.3, 1.2, latest and sha-abc1234 (the sha tag never moves)
tagset() { printf '%s\n' "$1:$version" "$1:${version%.*}" "$1:latest" "$1:sha-${GITHUB_SHA::7}"; }

tags="$(tagset "ghcr.io/${GITHUB_REPOSITORY_OWNER,,}/nipo-$svc")"
dockerhub=false
if [[ "${PUSH:-}" == true ]]; then
  if [[ "${DH_READY:-}" == true ]]; then
    tags+=$'\n'"$(tagset "${DH_USER,,}/nipo-$svc")"
    dockerhub=true
  else
    echo "::warning::DOCKERHUB_USERNAME / DOCKERHUB_TOKEN secrets are not set, skipping Docker Hub"
  fi
fi

{
  echo "version=$version"
  echo "dockerhub=$dockerhub"
  echo "tags<<EOF"; echo "$tags"; echo "EOF"
  echo "labels<<EOF"
  echo "org.opencontainers.image.source=https://github.com/$GITHUB_REPOSITORY"
  echo "org.opencontainers.image.version=$version"
  echo "org.opencontainers.image.revision=$GITHUB_SHA"
  echo "EOF"
} >> "$GITHUB_OUTPUT"

echo "$svc -> $version"
