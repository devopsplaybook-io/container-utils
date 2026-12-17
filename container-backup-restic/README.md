# container-backup-restic

Container image that backs up a data directory to a [restic](https://restic.net/)
repository and restores it when the directory is empty. It replaces the legacy
`container-backup.sh` script fetched at pod startup: the restic binary, the
script and a small TypeScript entrypoint are baked into the image, so pods no
longer download anything at runtime. The entrypoint wraps the bash script and
exports its logs and lifecycle metrics over OpenTelemetry.

The image is published on Docker Hub as
[`devopsplaybookio/container-backup-restic`](https://hub.docker.com/r/devopsplaybookio/container-backup-restic).

## Roles

The same container is used twice in a pod. `BACKUP_ROLE` selects the behaviour
(a positional argument is accepted as a fallback when `BACKUP_ROLE` is unset):

- **`init`** — startup role, used as an `initContainer`: removes
  `<BACKUP_FOLDER>/lost+found` if present, checks whether `<BACKUP_FOLDER>` is
  empty and restores the latest snapshot if it is (initializing the repository
  first if needed). Exits once done; it never backs up.
- **`backup`** — long-running sidecar: waits `BACKUP_INTERVAL` seconds, then
  backs up `<BACKUP_FOLDER>` every `BACKUP_INTERVAL` seconds. It waits the same
  interval before the first backup so a freshly started or restored pod is not
  backed up immediately.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `BACKUP_ROLE` | _(required)_ | `init` or `backup` |
| `BACKUP_FOLDER` | `/data` | Directory to back up / restore into |
| `BACKUP_RESTIC_REPO` | _(required)_ | Restic repository URI (for example `s3:...`) |
| `RESTIC_PASSWORD` | _(required)_ | Password used to encrypt the restic repository |
| `BACKUP_INTERVAL` | `21600` | Seconds to wait before the first backup and between backups (default 6h) |
| `BACKUP_OPTIONS` | _(empty)_ | Additional command-line arguments passed to every restic command |
| `BACKUP_DO_CLEANUP` | `Y` | Set to `Y` to forget/prune old snapshots after each backup |
| `BACKUP_CLEANUP_AGE_DAYS` | `30` | Snapshots older than this many days are eligible for deletion |
| `BACKUP_CLEANUP_KEEP_COUNT` | `3` | Minimum number of most-recent snapshots to keep regardless of age |

Restic also honors its native variables such as `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`, `B2_ACCOUNT_ID`, etc., depending
on the chosen backend. See the [restic
documentation](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html)
for the full list.

The `BACKUP_DO_CLEANUP`, `BACKUP_CLEANUP_AGE_DAYS` and `BACKUP_CLEANUP_KEEP_COUNT`
names are kept from `container-backup.sh` so existing secrets keep working. The
legacy `BACKUP_DO_PROCESS`, `BACKUP_DO_RESTORE`, `BACKUP_DO_START_DELAY` and
`BACKUP_DO_LOOP_FREQUENCY` variables are not read: the role now comes from
`BACKUP_ROLE` and the timing from `BACKUP_INTERVAL`.

## OpenTelemetry

The container entrypoint is a TypeScript service built on
[`@devopsplaybook.io/otel-utils`](https://www.npmjs.com/package/@devopsplaybook.io/otel-utils),
the same OpenTelemetry standardisation used by the other applications. It runs
the bash script as a child process, reads structured log/lifecycle events from a
dedicated pipe and restic's stdout/stderr, and exports them to the OTLP HTTP
collector. Messages are still mirrored to stdout/stderr by default.

The cluster-standard variables from the `didiercloud-otel-common-local` Secret
are supported directly:

| Variable | Default | Description |
| --- | --- | --- |
| `OPENTELEMETRY_COLLECTOR_HTTP_LOGS` | _(empty)_ | OTLP HTTP logs endpoint; no log export when empty |
| `OPENTELEMETRY_COLLECTOR_HTTP_METRICS` | _(empty)_ | OTLP HTTP metrics endpoint; no metric export when empty |
| `OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER` | _(empty)_ | Bare bearer token sent as `Authorization: Bearer <token>` |
| `OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_INTERVAL_SECONDS` | `60` | Log batch export interval |
| `OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_INTERVAL_SECONDS` | `60` | Metric export interval |
| `OPENTELEMETRY_COLLECTOR_HTTP_TIMEOUT_MILLIS` | `10000` | OTLP HTTP timeout |
| `OPENTELEMETRY_COLLECTOR_HTTP_COMPRESSION` | `none` | `none` or `gzip` |
| `OPENTELEMETRY_COLLECTOR_HTTP_HEADERS` | _(empty)_ | JSON object of extra HTTP headers |
| `OPENTELEMETRY_CONSOLE_LOG_MODE` | `always` | `always`, `fallback` or `never` |
| `OPENTELEMETRY_LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn` or `error` |
| `OPENTELEMETRY_DIAG_LOG_LEVEL` | `none` | OpenTelemetry SDK diagnostics level |
| `OPENTELEMETRY_RESOURCE_ATTRIBUTES` | _(empty)_ | JSON object of extra resource attributes |
| `SERVICE_ID` | `container-backup-restic` | Service name and metric prefix |
| `VERSION` | image `package.json` version | Service version |
| `SERVICE_INSTANCE_ID` / `DEPLOYMENT_ENVIRONMENT_NAME` | _(empty)_ | Optional resource identity attributes |

Standard OpenTelemetry fallbacks are also read when the matching
`OPENTELEMETRY_*` variable is not set: `OTEL_SERVICE_NAME`,
`OTEL_EXPORTER_OTLP_ENDPOINT` (the `/v1/logs` and `/v1/metrics` paths are
appended), `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`,
`OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`
(comma-separated `key=value` pairs), `OTEL_RESOURCE_ATTRIBUTES`,
`OTEL_EXPORTER_OTLP_TIMEOUT` and `OTEL_EXPORTER_OTLP_COMPRESSION`.

### Metrics

Metric names are prefixed with `<SERVICE_ID>.` (default
`container-backup-restic.`). Duration histograms are in seconds.

| Metric | Type | Attributes | Description |
| --- | --- | --- | --- |
| `backup.count` | counter | `result` (`success` / `failure`) | Completed backup runs |
| `backup.duration` | histogram (s) | `result` | Duration of backup runs |
| `cleanup.count` | counter | `result` (`success` / `failure`) | Completed cleanup runs |
| `cleanup.duration` | histogram (s) | `result` | Duration of cleanup runs |
| `restore.count` | counter | `result` (`success` / `failure` / `skipped`), `reason` (`folder_not_empty` / `no_snapshot`) on skipped | Restore attempts and skips |
| `restore.duration` | histogram (s) | `result` (`success` / `failure`) | Duration of restore runs |

### Logs

Every script message is exported as a log record with attributes `log.module=backup`,
`backup.role` (resolved role), `source=script`; restic stdout/stderr lines are
exported with `source=restic` and `stream=stdout|stderr`.

## Usage: Kubernetes

```yaml
spec:
  initContainers:
    - name: backup-restic-init
      image: devopsplaybookio/container-backup-restic:0.2.0
      imagePullPolicy: IfNotPresent
      env:
        - name: BACKUP_ROLE
          value: init
      envFrom:
        - secretRef:
            name: didiercloud-application-backup-my-app
        - secretRef:
            name: didiercloud-otel-common-local
      volumeMounts:
        - name: pod-volume
          mountPath: /data
  containers:
    - name: my-application
      # ...
    - name: backup-restic-backup
      image: devopsplaybookio/container-backup-restic:0.2.0
      imagePullPolicy: IfNotPresent
      env:
        - name: BACKUP_ROLE
          value: backup
      envFrom:
        - secretRef:
            name: didiercloud-application-backup-my-app
        - secretRef:
            name: didiercloud-otel-common-local
      volumeMounts:
        - name: pod-volume
          mountPath: /data
```

Store `BACKUP_RESTIC_REPO`, `RESTIC_PASSWORD`, the backend credentials and any
override in a Kubernetes `Secret` (or a synced secret managed in
`restic-secrets-manager`), never as plaintext `value:` entries. In a Kubernetes
deployment the image runs as root so it can restore files onto volumes mounted
with root ownership, matching the previous `restic/restic` containers.

The first `init` run on a fresh volume initializes the repository, finds no
snapshot and exits cleanly so the application starts with an empty directory.
The first backup happens `BACKUP_INTERVAL` seconds after the sidecar starts.

## Usage: Local

```bash
docker run --rm \
  -v "$(pwd)/data:/data" \
  -e BACKUP_ROLE=backup \
  -e BACKUP_RESTIC_REPO=/repo \
  -e RESTIC_PASSWORD=change-me \
  -e BACKUP_INTERVAL=60 \
  -v "$(pwd)/repo:/repo" \
  devopsplaybookio/container-backup-restic:0.2.0
```

## Image tags

Tags follow the version in [`package.json`](./package.json):

- `0.2.0` — exact version, built from `main` only (use this one, with
  `imagePullPolicy: IfNotPresent`; do not use `latest` or `beta` in clusters)
- `<major>.<minor>`, `<major>`, `latest` — aliases of the latest release
- `beta` — mutable build from pull requests and `main`
- `beta-pr-<number>` — immutable build from a pull request

Images are multi-architecture: `linux/amd64` and `linux/arm64/v8`.

## Building

```bash
docker build -t devopsplaybookio/container-backup-restic:0.2.0 .
```

The image build compiles the TypeScript entrypoint in a Node 22 stage and ships
`restic`, `jq`, `bash` and Node 22 in the runtime stage.

GitHub Actions workflows in [`.github/workflows`](../.github/workflows):

- `main-build.yml` — on push to `main`, builds and pushes the release tags
  (`<version>`, `<major>.<minor>`, `<major>`, `latest`, `beta`)
- `pr-check.yml` — on pull request, checks the version bump, lints the script,
  builds/lints/tests the TypeScript wrapper, runs a build/backup/restore smoke
  test with OpenTelemetry export assertions and pushes the `beta-pr-<number>`
  and `beta` tags
