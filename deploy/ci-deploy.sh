#!/bin/sh
# Reference copy of the deploy script on the NAS; CI calls it as: ci-deploy.sh vX.Y.Z
# Install ONCE outside the git checkout (so a push cannot change it):
#   /volume1/docker/sentinel-ci-deploy.sh   (chmod 755)
# NB: the NAS (UGOS) enforces `ForceCommand /etc/ssh/force_command.sh` via sshd_config, so `command=` in
# authorized_keys does not work: the deploy key is a full shell. Protect it via the GitHub Environment.
set -eu
APP=/volume1/docker/sentinel
TAG="${1:-}"
printf '%s' "$TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' || { echo "invalid tag" >&2; exit 2; }

cd "$APP"
export GIT_TERMINAL_PROMPT=0
git fetch --quiet --tags --force origin master
SHA="$(git rev-parse "refs/tags/$TAG^{commit}")"
git merge-base --is-ancestor "$SHA" origin/master || { echo "tag $TAG is not on master" >&2; exit 1; }
echo "== checkout $TAG ($SHA) =="
git checkout --force --detach "$SHA"

# compose itself reads .env for ${SENTINEL_TAG}.
if grep -q '^SENTINEL_TAG=' .env; then sed -i "s|^SENTINEL_TAG=.*|SENTINEL_TAG=$TAG|" .env; else echo "SENTINEL_TAG=$TAG" >> .env; fi

echo "== pull + up =="
docker compose pull --quiet sentinel
docker compose up -d --no-build --force-recreate sentinel

echo "== waiting for healthy =="
i=0
while [ $i -lt 30 ]; do
  s="$(docker inspect -f '{{.State.Health.Status}}' sentinel 2>/dev/null || echo none)"
  [ "$s" = healthy ] && { echo "deploy $TAG OK"; docker image prune -f >/dev/null; exit 0; }
  i=$((i+1)); sleep 2
done
echo "ERROR: sentinel not healthy after deploy of $TAG" >&2
docker logs --tail 30 sentinel >&2 || true
exit 1
