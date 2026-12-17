import { spawn, type ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import type { LogAttributes, ModuleLogger } from "@devopsplaybook.io/otel-utils";
import type { OperationTracker } from "./Metrics";
import {
  LineBuffer,
  ScriptEventParser,
  type ScriptEvent,
  type ScriptLogEvent,
} from "./ScriptEvents";

export const SCRIPT_EVENT_FD = "3";

export interface ScriptLogger {
  trace(message: string, attributes?: LogAttributes): void;
  debug(message: string, attributes?: LogAttributes): void;
  info(message: string, attributes?: LogAttributes): void;
  warn(message: string, attributes?: LogAttributes): void;
  error(message: string, attributes?: LogAttributes): void;
}

export class ModuleScriptLogger implements ScriptLogger {
  constructor(private readonly logger: ModuleLogger) {}

  public trace(message: string, attributes?: LogAttributes): void {
    this.logger.trace(message, attributes);
  }

  public debug(message: string, attributes?: LogAttributes): void {
    this.logger.debug(message, attributes);
  }

  public info(message: string, attributes?: LogAttributes): void {
    this.logger.info(message, attributes);
  }

  public warn(message: string, attributes?: LogAttributes): void {
    this.logger.warn(message, attributes);
  }

  public error(message: string, attributes?: LogAttributes): void {
    this.logger.error(message, undefined, attributes);
  }
}

export interface BackupScriptRunnerOptions {
  scriptPath: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  logger: ScriptLogger;
  tracker: Pick<OperationTracker, "onEvent">;
  spawnProcess?: typeof spawn;
}

function logScriptEvent(logger: ScriptLogger, event: ScriptLogEvent): void {
  const attributes = { source: "script" };
  switch (event.level) {
    case "trace":
      logger.trace(event.message, attributes);
      break;
    case "debug":
      logger.debug(event.message, attributes);
      break;
    case "warn":
      logger.warn(event.message, attributes);
      break;
    case "error":
      logger.error(event.message, attributes);
      break;
    default:
      logger.info(event.message, attributes);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class BackupScriptRunner {
  private readonly options: BackupScriptRunnerOptions;
  private child: ChildProcess | undefined;

  constructor(options: BackupScriptRunnerOptions) {
    this.options = options;
  }

  public stop(signal: NodeJS.Signals): void {
    if (
      !this.child ||
      this.child.exitCode !== null ||
      this.child.signalCode !== null
    ) {
      return;
    }
    try {
      this.child.kill(signal);
    } catch {
      // best effort; the container runtime sends SIGKILL after the grace period
    }
  }

  public run(): Promise<number> {
    const {
      scriptPath,
      args = [],
      env = process.env,
      logger,
      tracker,
      spawnProcess = spawn,
    } = this.options;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (code: number): void => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(code);
      };

      const eventParser = new ScriptEventParser();
      const stdoutLines = new LineBuffer();
      const stderrLines = new LineBuffer();

      const handleScriptEvent = (event: ScriptEvent): void => {
        if (event.kind === "log") {
          logScriptEvent(logger, event);
          return;
        }
        tracker.onEvent(event);
      };

      const handleOutputLine = (
        line: string,
        stream: "stdout" | "stderr",
      ): void => {
        if (line.trim() === "") {
          return;
        }
        logger.info(line, { source: "restic", stream });
      };

      const drainEventParser = (): void => {
        for (const event of eventParser.flush()) {
          handleScriptEvent(event);
        }
      };
      const drainStdout = (): void => {
        for (const line of stdoutLines.flush()) {
          handleOutputLine(line, "stdout");
        }
      };
      const drainStderr = (): void => {
        for (const line of stderrLines.flush()) {
          handleOutputLine(line, "stderr");
        }
      };

      let child: ChildProcess;
      try {
        child = spawnProcess(scriptPath, args, {
          env: { ...env, BACKUP_EVENT_FD: SCRIPT_EVENT_FD },
          stdio: ["ignore", "pipe", "pipe", "pipe"],
        });
      } catch (error) {
        logger.error(
          `Failed to start backup script: ${errorMessage(error)}`,
          { source: "wrapper" },
        );
        finish(1);
        return;
      }
      this.child = child;

      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        for (const line of stdoutLines.push(chunk)) {
          handleOutputLine(line, "stdout");
        }
      });
      child.stdout?.on("end", drainStdout);

      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        for (const line of stderrLines.push(chunk)) {
          handleOutputLine(line, "stderr");
        }
      });
      child.stderr?.on("end", drainStderr);

      const eventStream = child.stdio[3] as Readable | null | undefined;
      if (eventStream) {
        eventStream.setEncoding("utf8");
        eventStream.on("data", (chunk: string) => {
          for (const event of eventParser.push(chunk)) {
            handleScriptEvent(event);
          }
        });
        eventStream.on("end", drainEventParser);
      }

      child.on("error", (error) => {
        if (child.pid === undefined) {
          logger.error(
            `Failed to start backup script: ${errorMessage(error)}`,
            { source: "wrapper" },
          );
          finish(1);
          return;
        }
        logger.error(
          `Backup script process error: ${errorMessage(error)}`,
          { source: "wrapper" },
        );
      });

      child.on("close", (code, signal) => {
        drainStdout();
        drainStderr();
        drainEventParser();
        if (signal) {
          logger.warn(`Backup script terminated by signal ${signal}`, {
            source: "wrapper",
          });
          finish(1);
          return;
        }
        finish(code ?? 1);
      });
    });
  }
}
