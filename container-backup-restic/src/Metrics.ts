import type { Counter, Histogram } from "@opentelemetry/api";
import type { StandardMeter } from "@devopsplaybook.io/otel-utils";
import type { ScriptEvent, ScriptLifecycleEvent } from "./ScriptEvents";

export type OperationResult = "success" | "failure";
export type RestoreResult = OperationResult | "skipped";

export const DURATION_BUCKETS_SECONDS = [
  0.01, 0.05, 0.1, 0.5, 1, 5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600,
];

export interface OperationMetricsInterface {
  recordBackup(result: OperationResult, durationSeconds?: number): void;
  recordCleanup(result: OperationResult, durationSeconds?: number): void;
  recordRestore(
    result: RestoreResult,
    durationSeconds?: number,
    reason?: string,
  ): void;
}

export class OperationMetrics implements OperationMetricsInterface {
  private readonly backupCount: Counter;
  private readonly backupDuration: Histogram;
  private readonly cleanupCount: Counter;
  private readonly cleanupDuration: Histogram;
  private readonly restoreCount: Counter;
  private readonly restoreDuration: Histogram;

  constructor(meter: StandardMeter) {
    this.backupCount = meter.createCounter("backup.count", {
      description: "Number of completed restic backup runs",
    });
    this.backupDuration = meter.createHistogram("backup.duration", {
      description: "Duration of restic backup runs in seconds",
      unit: "s",
      advice: { explicitBucketBoundaries: DURATION_BUCKETS_SECONDS },
    });
    this.cleanupCount = meter.createCounter("cleanup.count", {
      description: "Number of completed restic cleanup runs",
    });
    this.cleanupDuration = meter.createHistogram("cleanup.duration", {
      description: "Duration of restic cleanup runs in seconds",
      unit: "s",
      advice: { explicitBucketBoundaries: DURATION_BUCKETS_SECONDS },
    });
    this.restoreCount = meter.createCounter("restore.count", {
      description:
        "Number of restore attempts (including skipped restores)",
    });
    this.restoreDuration = meter.createHistogram("restore.duration", {
      description: "Duration of restic restore runs in seconds",
      unit: "s",
      advice: { explicitBucketBoundaries: DURATION_BUCKETS_SECONDS },
    });
  }

  public recordBackup(result: OperationResult, durationSeconds?: number): void {
    const attributes = { result };
    this.backupCount.add(1, attributes);
    if (durationSeconds !== undefined) {
      this.backupDuration.record(durationSeconds, attributes);
    }
  }

  public recordCleanup(
    result: OperationResult,
    durationSeconds?: number,
  ): void {
    const attributes = { result };
    this.cleanupCount.add(1, attributes);
    if (durationSeconds !== undefined) {
      this.cleanupDuration.record(durationSeconds, attributes);
    }
  }

  public recordRestore(
    result: RestoreResult,
    durationSeconds?: number,
    reason?: string,
  ): void {
    const attributes: Record<string, string> = { result };
    if (reason !== undefined && reason !== "") {
      attributes.reason = reason;
    }
    this.restoreCount.add(1, attributes);
    if (durationSeconds !== undefined) {
      this.restoreDuration.record(durationSeconds, attributes);
    }
  }
}

type OperationName = "backup" | "cleanup" | "restore";

function normalizeResult(value: unknown): OperationResult {
  return value === "success" ? "success" : "failure";
}

function optionalDuration(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value;
}

export class OperationTracker {
  private readonly startedAt: Partial<Record<OperationName, number>> = {};

  constructor(
    private readonly metrics: OperationMetricsInterface,
    private readonly clock: () => number = Date.now,
  ) {}

  public onEvent(
    event: ScriptEvent | ScriptLifecycleEvent,
    now: number = this.clock(),
  ): void {
    if (event.kind !== "event") {
      return;
    }
    const data = event.data ?? {};
    switch (event.event) {
      case "backup_started":
        this.startedAt.backup = now;
        break;
      case "backup_finished":
        this.metrics.recordBackup(
          normalizeResult(data.result),
          this.durationSinceStart("backup", now),
        );
        break;
      case "cleanup_started":
        this.startedAt.cleanup = now;
        break;
      case "cleanup_finished":
        this.metrics.recordCleanup(
          normalizeResult(data.result),
          this.durationSinceStart("cleanup", now),
        );
        break;
      case "restore_started":
        this.startedAt.restore = now;
        break;
      case "restore_finished":
        this.metrics.recordRestore(
          normalizeResult(data.result),
          this.durationSinceStart("restore", now),
        );
        break;
      case "restore_skipped": {
        const reason =
          typeof data.reason === "string" ? data.reason : undefined;
        delete this.startedAt.restore;
        this.metrics.recordRestore("skipped", undefined, reason);
        break;
      }
    }
  }

  private durationSinceStart(
    operation: OperationName,
    now: number,
  ): number | undefined {
    const startedAt = this.startedAt[operation];
    delete this.startedAt[operation];
    if (startedAt === undefined) {
      return undefined;
    }
    return optionalDuration(Math.max(0, now - startedAt) / 1000);
  }
}
