export type ScriptLogLevel = "trace" | "debug" | "info" | "warn" | "error";

export const SCRIPT_LOG_LEVELS: readonly ScriptLogLevel[] = [
  "trace",
  "debug",
  "info",
  "warn",
  "error",
];

export const SCRIPT_EVENT_NAMES = [
  "restore_started",
  "restore_finished",
  "restore_skipped",
  "backup_started",
  "backup_finished",
  "cleanup_started",
  "cleanup_finished",
] as const;

export type ScriptEventName = (typeof SCRIPT_EVENT_NAMES)[number];

export interface ScriptLogEvent {
  kind: "log";
  level: ScriptLogLevel;
  message: string;
}

export interface ScriptLifecycleEvent {
  kind: "event";
  event: ScriptEventName;
  data: Record<string, unknown>;
}

export type ScriptEvent = ScriptLogEvent | ScriptLifecycleEvent;

export class LineBuffer {
  private buffer = "";

  public push(chunk: string): string[] {
    this.buffer += chunk;
    const lines: string[] = [];
    let newline = this.buffer.indexOf("\n");
    while (newline !== -1) {
      lines.push(this.buffer.slice(0, newline).replace(/\r$/, ""));
      this.buffer = this.buffer.slice(newline + 1);
      newline = this.buffer.indexOf("\n");
    }
    return lines;
  }

  public flush(): string[] {
    if (this.buffer === "") {
      return [];
    }
    const remaining = this.buffer.replace(/\r$/, "");
    this.buffer = "";
    return [remaining];
  }
}

export function parseScriptEvent(line: string): ScriptEvent | undefined {
  const trimmed = line.trim();
  if (trimmed === "") {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  const record = parsed as Record<string, unknown>;

  if (record.kind === "log") {
    if (typeof record.message !== "string") {
      return undefined;
    }
    const level = SCRIPT_LOG_LEVELS.includes(
      record.level as ScriptLogLevel,
    )
      ? (record.level as ScriptLogLevel)
      : "info";
    return { kind: "log", level, message: record.message };
  }

  if (record.kind === "event") {
    if (
      typeof record.event !== "string" ||
      !(SCRIPT_EVENT_NAMES as readonly string[]).includes(record.event)
    ) {
      return undefined;
    }
    const data =
      typeof record.data === "object" &&
      record.data !== null &&
      !Array.isArray(record.data)
        ? (record.data as Record<string, unknown>)
        : {};
    return {
      kind: "event",
      event: record.event as ScriptEventName,
      data,
    };
  }

  return undefined;
}

export class ScriptEventParser {
  private buffer = new LineBuffer();

  public push(chunk: string): ScriptEvent[] {
    const events: ScriptEvent[] = [];
    for (const line of this.buffer.push(chunk)) {
      const event = parseScriptEvent(line);
      if (event) {
        events.push(event);
      }
    }
    return events;
  }

  public flush(): ScriptEvent[] {
    const events: ScriptEvent[] = [];
    for (const line of this.buffer.flush()) {
      const event = parseScriptEvent(line);
      if (event) {
        events.push(event);
      }
    }
    return events;
  }
}
