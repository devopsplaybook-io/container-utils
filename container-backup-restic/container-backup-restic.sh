#!/usr/bin/env bash
set -euo pipefail

event_stream_enabled() {
  [ -n "${BACKUP_EVENT_FD:-}" ] || return 1
  { : >&"${BACKUP_EVENT_FD}"; } 2>/dev/null
}

emit_log() {
  local level="$1"
  local message="$2"
  if event_stream_enabled && command -v jq >/dev/null 2>&1; then
    jq -cn --arg kind "log" --arg level "${level}" --arg message "${message}" \
      '{kind:$kind, level:$level, message:$message}' >&"${BACKUP_EVENT_FD}" || true
  elif [ "${level}" = "error" ]; then
    echo "($(date '+%Y-%m-%d %H:%M:%S')) ERROR - ${message}"
  else
    echo "($(date '+%Y-%m-%d %H:%M:%S')) ${message}"
  fi
}

log() {
  emit_log info "$1"
}

log_error() {
  emit_log error "$1"
}

fail() {
  log_error "$1"
  exit 1
}

emit_event() {
  local event="$1"
  local data="${2-}"
  [ -n "${data}" ] || data='{}'
  if event_stream_enabled && command -v jq >/dev/null 2>&1; then
    jq -cn --arg kind "event" --arg event "${event}" --argjson data "${data}" \
      '{kind:$kind, event:$event, data:$data}' >&"${BACKUP_EVENT_FD}" || true
  fi
}

BACKUP_FOLDER="${BACKUP_FOLDER:-/data}"
BACKUP_INTERVAL="${BACKUP_INTERVAL:-21600}"
BACKUP_DO_CLEANUP="${BACKUP_DO_CLEANUP:-Y}"
BACKUP_CLEANUP_AGE_DAYS="${BACKUP_CLEANUP_AGE_DAYS:-30}"
BACKUP_CLEANUP_KEEP_COUNT="${BACKUP_CLEANUP_KEEP_COUNT:-3}"
BACKUP_OPTIONS="${BACKUP_OPTIONS:-}"
RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-/tmp/restic-cache}"
export RESTIC_CACHE_DIR

ROLE="${BACKUP_ROLE:-${1:-}}"
if [ "${ROLE}" != "init" ] && [ "${ROLE}" != "backup" ]; then
  fail "BACKUP_ROLE must be 'init' or 'backup' (got '${ROLE}')"
fi

if [ -z "${BACKUP_RESTIC_REPO:-}" ]; then
  fail "Missing Environment Variable: BACKUP_RESTIC_REPO"
fi
if [ -z "${RESTIC_PASSWORD:-}" ]; then
  fail "Missing Environment Variable: RESTIC_PASSWORD"
fi
if [ ! -d "${BACKUP_FOLDER}" ]; then
  fail "Backup Folder Doesn't Exist: ${BACKUP_FOLDER}"
fi
if ! command -v restic >/dev/null 2>&1; then
  fail "Restic command not found"
fi
if ! command -v jq >/dev/null 2>&1; then
  fail "jq command not found"
fi
case "${BACKUP_INTERVAL}" in
  '' | *[!0-9]*) fail "BACKUP_INTERVAL must be an integer number of seconds (got '${BACKUP_INTERVAL}')" ;;
esac
case "${BACKUP_CLEANUP_AGE_DAYS}" in
  '' | *[!0-9]*) fail "BACKUP_CLEANUP_AGE_DAYS must be an integer number of days (got '${BACKUP_CLEANUP_AGE_DAYS}')" ;;
esac
case "${BACKUP_CLEANUP_KEEP_COUNT}" in
  '' | *[!0-9]*) fail "BACKUP_CLEANUP_KEEP_COUNT must be an integer (got '${BACKUP_CLEANUP_KEEP_COUNT}')" ;;
esac

# BACKUP_OPTIONS is a space-separated list of additional restic flags.
restic_run() {
  # shellcheck disable=SC2086
  restic -r "${BACKUP_RESTIC_REPO}" ${BACKUP_OPTIONS} "$@"
}

ensure_repository() {
  if restic_run snapshots >/dev/null 2>&1; then
    log "Repository is initialized"
  else
    log "Repository is not initialized, initializing"
    restic_run init
  fi
}

SLEEP_PID=""
on_signal() {
  log "Received termination signal, exiting"
  if [ -n "${SLEEP_PID}" ]; then
    kill "${SLEEP_PID}" 2>/dev/null || true
  fi
  exit 0
}
trap on_signal TERM INT

sleep_interval() {
  sleep "$1" &
  SLEEP_PID=$!
  wait "${SLEEP_PID}" || true
  SLEEP_PID=""
}

run_init() {
  if [ -d "${BACKUP_FOLDER}/lost+found" ]; then
    log "Removing ${BACKUP_FOLDER}/lost+found"
    rm -rf "${BACKUP_FOLDER}/lost+found"
  fi

  if [ -n "$(ls -A "${BACKUP_FOLDER}")" ]; then
    log "Backup folder is not empty, skipping restore"
    emit_event restore_skipped '{"reason":"folder_not_empty"}'
    return 0
  fi

  log "Backup folder is empty"
  ensure_repository

  local snapshots
  snapshots="$(restic_run snapshots --json)"
  if printf '%s' "${snapshots}" | jq -e 'length > 0' >/dev/null; then
    log "Restoring latest snapshot"
    emit_event restore_started
    if restic_run restore latest --target "${BACKUP_FOLDER}"; then
      log "Snapshot restored"
      emit_event restore_finished '{"result":"success"}'
    else
      emit_event restore_finished '{"result":"failure"}'
      fail "Restore failed"
    fi
  else
    log "No snapshot to restore"
    emit_event restore_skipped '{"reason":"no_snapshot"}'
  fi
}

run_backup() {
  ensure_repository

  log "First backup in ${BACKUP_INTERVAL}s"
  sleep_interval "${BACKUP_INTERVAL}"

  while true; do
    cd "${BACKUP_FOLDER}"
    log "Removing stale locks"
    restic_run unlock || true
    log "Starting backup"
    emit_event backup_started
    if restic_run backup --group-by paths .; then
      log "Finished backup"
      emit_event backup_finished '{"result":"success"}'
    else
      log_error "Backup failed"
      emit_event backup_finished '{"result":"failure"}'
    fi

    if [ "${BACKUP_DO_CLEANUP}" = "Y" ]; then
      log "Starting cleanup (keep last ${BACKUP_CLEANUP_KEEP_COUNT}, remove older than ${BACKUP_CLEANUP_AGE_DAYS} days)"
      emit_event cleanup_started
      if restic_run forget --group-by paths \
        --keep-last "${BACKUP_CLEANUP_KEEP_COUNT}" \
        --keep-within "${BACKUP_CLEANUP_AGE_DAYS}d" \
        --prune; then
        log "Finished cleanup"
        emit_event cleanup_finished '{"result":"success"}'
      else
        log_error "Cleanup failed"
        emit_event cleanup_finished '{"result":"failure"}'
      fi
    fi

    log "Next backup in ${BACKUP_INTERVAL}s"
    sleep_interval "${BACKUP_INTERVAL}"
  done
}

if [ "${ROLE}" = "init" ]; then
  run_init
else
  run_backup
fi
