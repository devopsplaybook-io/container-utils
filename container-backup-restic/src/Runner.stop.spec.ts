import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { LogAttributes } from "@devopsplaybook.io/otel-utils";
import { BackupScriptRunner, type ScriptLogger } from "./Runner";
import type { ScriptEvent } from "./ScriptEvents";

class FakeChild extends EventEmitter {
  public readonly stdout = new PassThrough();
  public readonly stderr = new PassThrough();
  public readonly eventStream = new PassThrough();
  public readonly stdio: unknown[];
  public pid: number | undefined = 1234;
  public exitCode: number | null = null;
  public signalCode: NodeJS.Signals | null = null;
  public readonly killedWith: NodeJS.Signals[] = [];

  constructor() {
    super();
    this.stdio = ["ignore", this.stdout, this.stderr, this.eventStream];
  }

  public kill(signal: NodeJS.Signals): boolean {
    this.killedWith.push(signal);
    return true;
  }
}

interface LoggedEntry {
  level: string;
  message: string;
  attributes?: LogAttributes;
}

function createLogger(): { logger: ScriptLogger; entries: LoggedEntry[] } {
  const entries: LoggedEntry[] = [];
  const record =
    (level: string) => (message: string, attributes?: LogAttributes) => {
      entries.push({ level, message, attributes });
    };
  return {
    entries,
    logger: {
      trace: record("trace"),
      debug: record("debug"),
      info: record("info"),
      warn: record("warn"),
      error: record("error"),
    },
  };
}

describe("BackupScriptRunner stop and lifecycle", () => {
  it("forwards a signal to the child and resolves with its exit code", async () => {
    const child = new FakeChild();
    const spawnProcess = jest.fn(() => child as unknown as ChildProcess);
    const { logger, entries } = createLogger();
    const events: ScriptEvent[] = [];
    const runner = new BackupScriptRunner({
      scriptPath: "/fake/script",
      env: {},
      logger,
      tracker: { onEvent: (event) => events.push(event) },
      spawnProcess: spawnProcess as unknown as typeof import("node:child_process").spawn,
    });

    const runPromise = runner.run();
    expect(spawnProcess).toHaveBeenCalledWith(
      "/fake/script",
      [],
      expect.objectContaining({
        env: { BACKUP_EVENT_FD: "3" },
        stdio: ["ignore", "pipe", "pipe", "pipe"],
      }),
    );

    runner.stop("SIGTERM");
    expect(child.killedWith).toEqual(["SIGTERM"]);

    child.eventStream.write(
      JSON.stringify({
        kind: "event",
        event: "backup_finished",
        data: { result: "success" },
      }) + "\n",
    );
    child.eventStream.end();
    child.stdout.end();
    child.stderr.end();
    child.exitCode = 0;
    child.emit("close", 0, null);

    await expect(runPromise).resolves.toBe(0);
    expect(events).toEqual([
      { kind: "event", event: "backup_finished", data: { result: "success" } },
    ]);

    runner.stop("SIGKILL");
    expect(child.killedWith).toEqual(["SIGTERM"]);
    expect(entries).toEqual([]);
  });

  it("resolves with 1 when the child exits through a signal", async () => {
    const child = new FakeChild();
    const { logger, entries } = createLogger();
    const runner = new BackupScriptRunner({
      scriptPath: "/fake/script",
      env: {},
      logger,
      tracker: { onEvent: () => undefined },
      spawnProcess: jest.fn(() => child as unknown as ChildProcess) as unknown as typeof import("node:child_process").spawn,
    });

    const runPromise = runner.run();
    child.signalCode = "SIGKILL";
    child.emit("close", null, "SIGKILL");

    await expect(runPromise).resolves.toBe(1);
    expect(entries).toContainEqual({
      level: "warn",
      message: "Backup script terminated by signal SIGKILL",
      attributes: { source: "wrapper" },
    });
  });

  it("reports a spawn error without a pid as a startup failure", async () => {
    const child = new FakeChild();
    child.pid = undefined;
    const { logger, entries } = createLogger();
    const runner = new BackupScriptRunner({
      scriptPath: "/fake/script",
      env: {},
      logger,
      tracker: { onEvent: () => undefined },
      spawnProcess: jest.fn(() => child as unknown as ChildProcess) as unknown as typeof import("node:child_process").spawn,
    });

    const runPromise = runner.run();
    child.emit("error", new Error("spawn /fake/script ENOENT"));

    await expect(runPromise).resolves.toBe(1);
    expect(
      entries.some(
        (entry) =>
          entry.level === "error" &&
          entry.attributes?.source === "wrapper" &&
          entry.message.includes("Failed to start backup script"),
      ),
    ).toBe(true);
  });

  it("ignores stop when no script is running", () => {
    const { logger } = createLogger();
    const runner = new BackupScriptRunner({
      scriptPath: "/fake/script",
      logger,
      tracker: { onEvent: () => undefined },
    });

    expect(() => runner.stop("SIGTERM")).not.toThrow();
  });
});
