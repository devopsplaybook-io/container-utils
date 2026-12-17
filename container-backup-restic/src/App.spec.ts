import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { main } from "./App";

function writeScript(directory: string, name: string, body: string): string {
  const file = path.join(directory, name);
  writeFileSync(file, `#!${process.execPath}\n${body}`, { mode: 0o755 });
  chmodSync(file, 0o755);
  return file;
}

describe("App main", () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(path.join(tmpdir(), "backup-app-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("runs the script and returns its exit code", async () => {
    const scriptPath = writeScript(
      workDir,
      "ok.js",
      `
const fs = require("node:fs");
const send = (value) => fs.writeSync(3, JSON.stringify(value) + "\\n");
send({ kind: "log", level: "info", message: "Backup folder is empty" });
send({ kind: "event", event: "restore_skipped", data: { reason: "no_snapshot" } });
send({ kind: "log", level: "info", message: "No snapshot to restore" });
`,
    );
    const exitCode = await main(
      {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        OPENTELEMETRY_CONSOLE_LOG_MODE: "never",
        BACKUP_SCRIPT_PATH: scriptPath,
        BACKUP_ROLE: "init",
      },
      [],
    );

    expect(exitCode).toBe(0);
  });

  it("returns the failing script exit code", async () => {
    const scriptPath = writeScript(
      workDir,
      "fail.js",
      `
const fs = require("node:fs");
fs.writeSync(
  3,
  JSON.stringify({ kind: "log", level: "error", message: "Restore failed" }) + "\\n",
);
process.exitCode = 3;
`,
    );
    const exitCode = await main(
      {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        OPENTELEMETRY_CONSOLE_LOG_MODE: "never",
        BACKUP_SCRIPT_PATH: scriptPath,
        BACKUP_ROLE: "init",
      },
      [],
    );

    expect(exitCode).toBe(3);
  });

  it("returns 1 on invalid OpenTelemetry configuration", async () => {
    const consoleError = jest
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      const exitCode = await main(
        {
          OPENTELEMETRY_CONSOLE_LOG_MODE: "never",
          OPENTELEMETRY_COLLECTOR_HTTP_HEADERS: "{invalid",
        },
        [],
      );
      expect(exitCode).toBe(1);
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining("Invalid OpenTelemetry configuration"),
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});
