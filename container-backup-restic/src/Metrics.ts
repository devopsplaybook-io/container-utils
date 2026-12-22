import type { Counter, Histogram } from "@opentelemetry/api";
import type { StandardMeter } from "@devopsplaybook.io/otel-utils";
import type { ScriptEvent, ScriptLifecycleEvent } from "./ScriptEvents";

export type OperationResult = "success" | "failure";
export type RestoreResult = OperationResult | "skipped";

export const DURATION_BUCKETS_SECONDS = [
  0.01, 0.05, 0.1, 0.5, 1, 5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600,
];

export interface OperationMetricsInterface {
  recordBackup(result: OperationResult): void;
  recordCleanup(result: OperationResult): void;
  recordRestore(
    result: RestoreResult,
    durationSeconds?: number,
    reason?: string,
  ): void;
}

export class OperationMetrics implements OperationMetricsInterface {
  private readonly backupCount: Counter;
  private readonly cleanupCount: Counter;
  private readonly restoreCount: Counter;
  private readonly restoreDuration: Histogram;

  constructor(meter: StandardMeter) {
    this.backupCount = meter.createCounter("backup.count", {
      description: "Number of completed restic backup runs",
    });
    this.cleanupCount = meter.createCounter("cleanup.count", {
      description: "Number of completed restic cleanup runs",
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

  public recordBackup(result: OperationResult): void {
    this.backupCount.add(1, { result });
  }

  public recordCleanup(result: OperationResult): void {
    this.cleanupCount.add(1, { result });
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
  private restoreStartedAt: number | undefined;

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
      case "backup_finished":
        this.metrics.recordBackup(normalizeResult(data.result));
        break;
      case "cleanup_finished":
        this.metrics.recordCleanup(normalizeResult(data.result));
        break;
      case "restore_started":
        this.restoreStartedAt = now;
        break;
      case "restore_finished":
        this.metrics.recordRestore(
          normalizeResult(data.result),
          this.takeRestoreDuration(now),
        );
        break;
      case "restore_skipped": {
        const reason =
          typeof data.reason === "string" ? data.reason : undefined;
        this.restoreStartedAt = undefined;
        this.metrics.recordRestore("skipped", undefined, reason);
        break;
      }
    }
  }

  private takeRestoreDuration(now: number): number | undefined {
    const startedAt = this.restoreStartedAt;
    this.restoreStartedAt = undefined;
    if (startedAt === undefined) {
      return undefined;
    }
    return optionalDuration(Math.max(0, now - startedAt) / 1000);
  }
}
