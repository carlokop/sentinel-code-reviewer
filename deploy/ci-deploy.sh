#!/bin/sh
# Referentiekopie van het deploy-script op de NAS; de CI roept het aan als: ci-deploy.sh vX.Y.Z
# Installeer EENMALIG buiten de git-checkout (niet door een push aanpasbaar):
#   /volume1/docker/sentinel-ci-deploy.sh   (chmod 755)
# NB: de NAS (UGOS) forceert via sshd_config `ForceCommand /etc/ssh/force_command.sh`, waardoor `command=` in
# authorized_keys niet werkt: de deploykey is een volledige shell. Bescherm hem via de GitHub-Environment.
set -eu
APP=/volume1/docker/sentinel
TAG="${1:-}"
printf '%s' "$TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' || { echo "ongeldige tag" >&2; exit 2; }

cd "$APP"
export GIT_TERMINAL_PROMPT=0
git fetch --quiet --tags --force origin master
SHA="$(git rev-parse "refs/tags/$TAG^{commit}")"
git merge-base --is-ancestor "$SHA" origin/master || { echo "tag $TAG staat niet op master" >&2; exit 1; }
echo "== checkout $TAG ($SHA) =="
git checkout --force --detach "$SHA"

# .env wordt door compose zelf gelezen voor ${SENTINEL_TAG}.
if grep -q '^SENTINEL_TAG=' .env; then sed -i "s|^SENTINEL_TAG=.*|SENTINEL_TAG=$TAG|" .env; else echo "SENTINEL_TAG=$TAG" >> .env; fi

echo "== pull + up =="
docker compose pull --quiet sentinel
docker compose up -d --no-build --force-recreate sentinel

echo "== wachten op healthy =="
i=0
while [ $i -lt 30 ]; do
  s="$(docker inspect -f '{{.State.Health.Status}}' sentinel 2>/dev/null || echo none)"
  [ "$s" = healthy ] && { echo "deploy $TAG OK"; docker image prune -f >/dev/null; exit 0; }
  i=$((i+1)); sleep 2
done
echo "FOUT: sentinel niet healthy na deploy van $TAG" >&2
docker logs --tail 30 sentinel >&2 || true
exit 1
