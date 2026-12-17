import type { Histogram, Counter } from "@opentelemetry/api";
import type { StandardMeter } from "@devopsplaybook.io/otel-utils";
import {
  DURATION_BUCKETS_SECONDS,
  OperationMetrics,
  OperationTracker,
  type OperationMetricsInterface,
  type OperationResult,
  type RestoreResult,
} from "./Metrics";
import type { ScriptEvent } from "./ScriptEvents";

interface RecordedValue {
  value: number;
  attributes?: Record<string, unknown>;
}

interface FakeInstrument {
  options: Record<string, unknown> | undefined;
  values: RecordedValue[];
}

function createFakeMeter(): {
  meter: StandardMeter;
  counters: Map<string, FakeInstrument>;
  histograms: Map<string, FakeInstrument>;
} {
  const counters = new Map<string, FakeInstrument>();
  const histograms = new Map<string, FakeInstrument>();
  const createInstrument = (
    target: Map<string, FakeInstrument>,
    name: string,
    options: Record<string, unknown> | undefined,
  ): FakeInstrument => {
    const instrument: FakeInstrument = { options, values: [] };
    target.set(name, instrument);
    return instrument;
  };
  const meter = {
    createCounter: (name: string, options?: Record<string, unknown>) => {
      const instrument = createInstrument(counters, name, options);
      return {
        add: (value: number, attributes?: Record<string, unknown>) => {
          if (attributes) {
            instrument.values.push({ value, attributes });
            return;
          }
          instrument.values.push({ value });
        },
      } as unknown as Counter;
    },
    createHistogram: (name: string, options?: Record<string, unknown>) => {
      const instrument = createInstrument(histograms, name, options);
      return {
        record: (value: number, attributes?: Record<string, unknown>) => {
          if (attributes) {
            instrument.values.push({ value, attributes });
            return;
          }
          instrument.values.push({ value });
        },
      } as unknown as Histogram;
    },
  } as unknown as StandardMeter;
  return { meter, counters, histograms };
}

describe("OperationMetrics", () => {
  it("registers counters and second-based duration histograms", () => {
    const { meter, counters, histograms } = createFakeMeter();
    new OperationMetrics(meter);

    expect(Array.from(counters.keys()).sort()).toEqual([
      "backup.count",
      "cleanup.count",
      "restore.count",
    ]);
    expect(Array.from(histograms.keys()).sort()).toEqual([
      "backup.duration",
      "cleanup.duration",
      "restore.duration",
    ]);
    for (const histogram of histograms.values()) {
      expect(histogram.options?.unit).toBe("s");
      const advice = (
        histogram.options as
          | { advice?: { explicitBucketBoundaries?: number[] } }
          | undefined
      )?.advice;
      expect(advice?.explicitBucketBoundaries).toEqual(
        DURATION_BUCKETS_SECONDS,
      );
      expect(typeof histogram.options?.description).toBe("string");
    }
    for (const counter of counters.values()) {
      expect(typeof counter.options?.description).toBe("string");
    }
  });

  it("records backup count and duration with the result attribute", () => {
    const { meter, counters, histograms } = createFakeMeter();
    const metrics = new OperationMetrics(meter);

    metrics.recordBackup("success", 12.5);
    metrics.recordBackup("failure");

    expect(counters.get("backup.count")?.values).toEqual([
      { value: 1, attributes: { result: "success" } },
      { value: 1, attributes: { result: "failure" } },
    ]);
    expect(histograms.get("backup.duration")?.values).toEqual([
      { value: 12.5, attributes: { result: "success" } },
    ]);
  });

  it("records cleanup count and duration with the result attribute", () => {
    const { meter, counters, histograms } = createFakeMeter();
    const metrics = new OperationMetrics(meter);

    metrics.recordCleanup("failure", 3);
    metrics.recordCleanup("success");

    expect(counters.get("cleanup.count")?.values).toEqual([
      { value: 1, attributes: { result: "failure" } },
      { value: 1, attributes: { result: "success" } },
    ]);
    expect(histograms.get("cleanup.duration")?.values).toEqual([
      { value: 3, attributes: { result: "failure" } },
    ]);
  });

  it("records restore count, optional duration and skipped reason", () => {
    const { meter, counters, histograms } = createFakeMeter();
    const metrics = new OperationMetrics(meter);

    metrics.recordRestore("success", 7.5);
    metrics.recordRestore("skipped", undefined, "no_snapshot");

    expect(counters.get("restore.count")?.values).toEqual([
      { value: 1, attributes: { result: "success" } },
      {
        value: 1,
        attributes: { result: "skipped", reason: "no_snapshot" },
      },
    ]);
    expect(histograms.get("restore.duration")?.values).toEqual([
      { value: 7.5, attributes: { result: "success" } },
    ]);
  });
});

interface RecordedCall {
  operation: string;
  result: OperationResult | RestoreResult;
  durationSeconds?: number;
  reason?: string;
}

function createFakeRecorder(): {
  recorder: OperationMetricsInterface;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  return {
    calls,
    recorder: {
      recordBackup: (result, durationSeconds) => {
        calls.push({ operation: "backup", result, durationSeconds });
      },
      recordCleanup: (result, durationSeconds) => {
        calls.push({ operation: "cleanup", result, durationSeconds });
      },
      recordRestore: (result, durationSeconds, reason) => {
        calls.push({ operation: "restore", result, durationSeconds, reason });
      },
    },
  };
}

function lifecycle(
  event: Extract<ScriptEvent, { kind: "event" }>["event"],
  data: Record<string, unknown> = {},
): ScriptEvent {
  return { kind: "event", event, data };
}

describe("OperationTracker", () => {
  it("measures backup and cleanup durations between started and finished events", () => {
    const { recorder, calls } = createFakeRecorder();
    let now = 1000;
    const tracker = new OperationTracker(recorder, () => now);

    tracker.onEvent(lifecycle("backup_started"));
    now = 4500;
    tracker.onEvent(lifecycle("backup_finished", { result: "success" }));
    tracker.onEvent(lifecycle("cleanup_started"));
    now = 6000;
    tracker.onEvent(lifecycle("cleanup_finished", { result: "failure" }));

    expect(calls).toEqual([
      { operation: "backup", result: "success", durationSeconds: 3.5 },
      { operation: "cleanup", result: "failure", durationSeconds: 1.5 },
    ]);
  });

  it("records restore success, failure and skipped events", () => {
    const { recorder, calls } = createFakeRecorder();
    const tracker = new OperationTracker(recorder);

    tracker.onEvent(lifecycle("restore_started"), 1000);
    tracker.onEvent(lifecycle("restore_finished", { result: "success" }), 2500);
    tracker.onEvent(lifecycle("restore_started"), 3000);
    tracker.onEvent(lifecycle("restore_finished", { result: "failure" }), 3400);
    tracker.onEvent(
      lifecycle("restore_skipped", { reason: "folder_not_empty" }),
      4000,
    );

    expect(calls).toEqual([
      { operation: "restore", result: "success", durationSeconds: 1.5, reason: undefined },
      { operation: "restore", result: "failure", durationSeconds: 0.4, reason: undefined },
      {
        operation: "restore",
        result: "skipped",
        durationSeconds: undefined,
        reason: "folder_not_empty",
      },
    ]);
  });

  it("records counts without duration when a start event was missed", () => {
    const { recorder, calls } = createFakeRecorder();
    const tracker = new OperationTracker(recorder);

    tracker.onEvent(lifecycle("backup_finished", { result: "failure" }), 500);

    expect(calls).toEqual([
      { operation: "backup", result: "failure", durationSeconds: undefined },
    ]);
  });

  it("treats any result other than success as failure", () => {
    const { recorder, calls } = createFakeRecorder();
    const tracker = new OperationTracker(recorder);

    tracker.onEvent(lifecycle("restore_started"), 0);
    tracker.onEvent(lifecycle("restore_finished", { result: "weird" }), 1000);

    expect(calls).toEqual([
      { operation: "restore", result: "failure", durationSeconds: 1, reason: undefined },
    ]);
  });

  it("ignores log events", () => {
    const { recorder, calls } = createFakeRecorder();
    const tracker = new OperationTracker(recorder);

    tracker.onEvent({ kind: "log", level: "info", message: "hello" }, 100);

    expect(calls).toEqual([]);
  });

  it("ignores skipped events without a reason string", () => {
    const { recorder, calls } = createFakeRecorder();
    const tracker = new OperationTracker(recorder);

    tracker.onEvent(lifecycle("restore_skipped", { reason: 42 }), 100);

    expect(calls).toEqual([
      { operation: "restore", result: "skipped", durationSeconds: undefined, reason: undefined },
    ]);
  });
});
