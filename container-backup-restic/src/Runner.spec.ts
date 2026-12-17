import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LogAttributes } from "@devopsplaybook.io/otel-utils";
import { BackupScriptRunner, type ScriptLogger } from "./Runner";
import type { ScriptEvent } from "./ScriptEvents";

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

function nodeScript(body: string): string {
  return `#!${process.execPath}\n${body}`;
}

function writeExecutableScript(
  directory: string,
  name: string,
  body: string,
): string {
  const file = path.join(directory, name);
  writeFileSync(file, body, { mode: 0o755 });
  chmodSync(file, 0o755);
  return file;
}

function testEnv(): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin" };
}

describe("BackupScriptRunner", () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(path.join(tmpdir(), "backup-runner-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("forwards script logs, restic output and lifecycle events", async () => {
    const scriptPath = writeExecutableScript(
      workDir,
      "success.js",
      nodeScript(`
const fs = require("node:fs");
const send = (value) => fs.writeSync(3, JSON.stringify(value) + "\\n");
send({ kind: "log", level: "info", message: "Starting backup" });
send({ kind: "event", event: "backup_started", data: {} });
process.stdout.write("restic stdout line\\n");
process.stderr.write("restic stderr line\\n");
send({ kind: "event", event: "backup_finished", data: { result: "success" } });
send({ kind: "log", level: "info", message: "Finished backup" });
process.stdout.write("args:" + process.argv.slice(2).join(",") + "\\n");
process.stdout.write("fd:" + process.env.BACKUP_EVENT_FD + "\\n");
`),
    );
    const { logger, entries } = createLogger();
    const events: ScriptEvent[] = [];
    const runner = new BackupScriptRunner({
      scriptPath,
      args: ["backup"],
      env: testEnv(),
      logger,
      tracker: { onEvent: (event) => events.push(event) },
    });

    const exitCode = await runner.run();

    expect(exitCode).toBe(0);
    expect(events).toEqual([
      { kind: "event", event: "backup_started", data: {} },
      { kind: "event", event: "backup_finished", data: { result: "success" } },
    ]);
    expect(entries).toContainEqual({
      level: "info",
      message: "Starting backup",
      attributes: { source: "script" },
    });
    expect(entries).toContainEqual({
      level: "info",
      message: "Finished backup",
      attributes: { source: "script" },
    });
    expect(entries).toContainEqual({
      level: "info",
      message: "restic stdout line",
      attributes: { source: "restic", stream: "stdout" },
    });
    expect(entries).toContainEqual({
      level: "info",
      message: "restic stderr line",
      attributes: { source: "restic", stream: "stderr" },
    });
    expect(entries).toContainEqual({
      level: "info",
      message: "args:backup",
      attributes: { source: "restic", stream: "stdout" },
    });
    expect(entries).toContainEqual({
      level: "info",
      message: "fd:3",
      attributes: { source: "restic", stream: "stdout" },
    });
  });

  it("returns the script exit code and forwards error logs on failure", async () => {
    const scriptPath = writeExecutableScript(
      workDir,
      "failure.js",
      nodeScript(`
const fs = require("node:fs");
const send = (value) => fs.writeSync(3, JSON.stringify(value) + "\\n");
send({ kind: "event", event: "restore_started", data: {} });
send({ kind: "event", event: "restore_finished", data: { result: "failure" } });
send({ kind: "log", level: "error", message: "Restore failed" });
process.exitCode = 2;
`),
    );
    const { logger, entries } = createLogger();
    const events: ScriptEvent[] = [];
    const runner = new BackupScriptRunner({
      scriptPath,
      env: testEnv(),
      logger,
      tracker: { onEvent: (event) => events.push(event) },
    });

    const exitCode = await runner.run();

    expect(exitCode).toBe(2);
    expect(events).toHaveLength(2);
    expect(entries).toContainEqual({
      level: "error",
      message: "Restore failed",
      attributes: { source: "script" },
    });
  });

  it("reassembles events split across writes", async () => {
    const scriptPath = writeExecutableScript(
      workDir,
      "chunked.js",
      nodeScript(`
const fs = require("node:fs");
const line = JSON.stringify({
  kind: "event",
  event: "backup_finished",
  data: { result: "success" },
}) + "\\n";
fs.writeSync(3, line.slice(0, 10));
setTimeout(() => {
  fs.writeSync(3, line.slice(10));
}, 20);
`),
    );
    const { logger } = createLogger();
    const events: ScriptEvent[] = [];
    const runner = new BackupScriptRunner({
      scriptPath,
      env: testEnv(),
      logger,
      tracker: { onEvent: (event) => events.push(event) },
    });

    const exitCode = await runner.run();

    expect(exitCode).toBe(0);
    expect(events).toEqual([
      { kind: "event", event: "backup_finished", data: { result: "success" } },
    ]);
  });

  it("reports a missing script as a wrapper error", async () => {
    const { logger, entries } = createLogger();
    const runner = new BackupScriptRunner({
      scriptPath: path.join(workDir, "does-not-exist"),
      env: testEnv(),
      logger,
      tracker: { onEvent: () => undefined },
    });

    const exitCode = await runner.run();

    expect(exitCode).toBe(1);
    expect(
      entries.some(
        (entry) =>
          entry.level === "error" &&
          entry.attributes?.source === "wrapper" &&
          entry.message.includes("Failed to start backup script"),
      ),
    ).toBe(true);
  });
});
