import {
  LineBuffer,
  parseScriptEvent,
  ScriptEventParser,
} from "./ScriptEvents";

describe("LineBuffer", () => {
  it("splits chunks on newlines and keeps incomplete lines buffered", () => {
    const buffer = new LineBuffer();
    expect(buffer.push("first\nsec")).toEqual(["first"]);
    expect(buffer.push("ond\r\nthird")).toEqual(["second"]);
    expect(buffer.push("\n")).toEqual(["third"]);
    expect(buffer.flush()).toEqual([]);
  });

  it("returns the remaining partial line on flush", () => {
    const buffer = new LineBuffer();
    expect(buffer.push("only-partial")).toEqual([]);
    expect(buffer.flush()).toEqual(["only-partial"]);
    expect(buffer.flush()).toEqual([]);
  });
});

describe("parseScriptEvent", () => {
  it("parses log events", () => {
    expect(
      parseScriptEvent(
        '{"kind":"log","level":"error","message":"Restore failed"}',
      ),
    ).toEqual({ kind: "log", level: "error", message: "Restore failed" });
  });

  it("defaults unknown log levels to info", () => {
    expect(
      parseScriptEvent('{"kind":"log","level":"verbose","message":"hello"}'),
    ).toEqual({ kind: "log", level: "info", message: "hello" });
  });

  it("parses lifecycle events with their data", () => {
    expect(
      parseScriptEvent(
        '{"kind":"event","event":"restore_skipped","data":{"reason":"folder_not_empty"}}',
      ),
    ).toEqual({
      kind: "event",
      event: "restore_skipped",
      data: { reason: "folder_not_empty" },
    });
  });

  it("defaults missing event data to an empty object", () => {
    expect(
      parseScriptEvent(
        '{"kind":"event","event":"backup_started","data":null}',
      ),
    ).toEqual({
      kind: "event",
      event: "backup_started",
      data: {},
    });
  });

  it.each([
    "",
    "   ",
    "not-json",
    "[]",
    "null",
    '{"kind":"log"}',
    '{"kind":"event","event":"unknown_event","data":{}}',
    '{"kind":"other"}',
  ])("ignores malformed or unknown line %p", (line) => {
    expect(parseScriptEvent(line)).toBeUndefined();
  });
});

describe("ScriptEventParser", () => {
  it("handles events split across chunks and flushes the last line", () => {
    const parser = new ScriptEventParser();
    const line1 =
      '{"kind":"log","level":"info","message":"Starting backup"}\n';
    const line2 = '{"kind":"event","event":"backup_finished","data":{"result":"success"}}';
    expect(parser.push(line1.slice(0, 12))).toEqual([]);
    expect(parser.push(line1.slice(12) + line2.slice(0, 20))).toEqual([
      { kind: "log", level: "info", message: "Starting backup" },
    ]);
    expect(parser.push(line2.slice(20) + "\n")).toEqual([
      {
        kind: "event",
        event: "backup_finished",
        data: { result: "success" },
      },
    ]);
    expect(parser.flush()).toEqual([]);
  });

  it("emits a complete line without trailing newline on flush", () => {
    const parser = new ScriptEventParser();
    const line =
      '{"kind":"event","event":"cleanup_started","data":{}}';
    expect(parser.push(line)).toEqual([]);
    expect(parser.flush()).toEqual([
      { kind: "event", event: "cleanup_started", data: {} },
    ]);
  });
});
