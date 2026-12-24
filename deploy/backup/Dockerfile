# The daily backup, and what deploy/backup/restore.sh runs (plan A6, docs/deploy/README.md):
#
#   docker build -t <name> deploy/backup
#
# Plain Dockerfile syntax only, so it also builds without BuildKit, for amd64 and arm64.
#
# Dependabot updates Alpine, and with it the PostgreSQL client. restic and supercronic are updated
# by hand: the version and both checksums, from the release page of each on GitHub.
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS downloads
ENV RESTIC_VERSION=0.20.0 \
  RESTIC_SHA256_x86_64=0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7 \
  RESTIC_SHA256_aarch64=1188daded239bccb5952a01d2ad33e77a0d3dc34f9d9fc1e7fdda618d44938ef \
  SUPERCRONIC_VERSION=0.2.52 \
  SUPERCRONIC_SHA256_x86_64=e618162b8c48b42027460defcfebf68349011c99c65e263a9965623a035be48f \
  SUPERCRONIC_SHA256_aarch64=24b5a952bd025cb4d49f900b9c68e3d7c525e155296b08457cb9bc6514be2a1d
RUN set -eu; \
  arch=$(apk --print-arch); \
  case $arch in x86_64) name=amd64 ;; aarch64) name=arm64 ;; *) echo "no $arch" >&2; exit 1 ;; esac; \
  eval "restic_sha=\$RESTIC_SHA256_$arch supercronic_sha=\$SUPERCRONIC_SHA256_$arch"; \
  wget -q -O restic.bz2 "https://github.com/restic/restic/releases/download/v$RESTIC_VERSION/restic_${RESTIC_VERSION}_linux_$name.bz2"; \
  wget -q -O supercronic "https://github.com/aptible/supercronic/releases/download/v$SUPERCRONIC_VERSION/supercronic-linux-$name"; \
  printf '%s  restic.bz2\n%s  supercronic\n' "$restic_sha" "$supercronic_sha" | sha256sum -c -; \
  bunzip2 restic.bz2; \
  chmod 755 restic supercronic; \
  mv restic supercronic /usr/local/bin/

FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
# The client has to have the major version of the database (deploy/compose.prod.yaml).
RUN apk add --no-cache bash curl flock jq postgresql17-client tzdata
COPY --from=downloads /usr/local/bin/ /usr/local/bin/
# The same uid as `node` of the API, which has to be able to use the pictures of a restore.
RUN addgroup -g 1000 backup && adduser -D -u 1000 -G backup backup \
  && mkdir -p /var/lib/backup /data/uploads \
  && chown backup:backup /var/lib/backup /data/uploads
COPY crontab lib.sh backup.sh verify.sh restore-steps.sh /opt/backup/
RUN chmod 755 /opt/backup/*.sh && chmod 644 /opt/backup/crontab /opt/backup/lib.sh

# The times of the crontab are those of Thailand, whatever the server has. The memory of restic
# stays below the limit of the container; its cache and temporary files are on the volume.
ENV PATH=/opt/backup:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  TZ=Asia/Bangkok \
  GOMEMLIMIT=180MiB GOMAXPROCS=2 \
  RESTIC_CACHE_DIR=/var/lib/backup/cache TMPDIR=/var/lib/backup/tmp
USER backup
WORKDIR /var/lib/backup
# Exec form: SIGTERM must reach supercronic, which then waits for a backup that is running.
CMD ["supercronic", "-passthrough-logs", "/opt/backup/crontab"]
