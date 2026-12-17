FROM alpine:3.21

RUN apk add --no-cache bash ca-certificates jq restic

COPY container-backup-restic.sh /usr/local/bin/container-backup-restic
RUN chmod +x /usr/local/bin/container-backup-restic

ENTRYPOINT ["/usr/local/bin/container-backup-restic"]
