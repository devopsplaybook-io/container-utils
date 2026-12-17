import type {
  Compression,
  ConfigOTelInterface,
  ConsoleLogMode,
  DiagLogLevelName,
  LogLevel,
  ResourceAttributeValue,
  TraceSampler,
} from "@devopsplaybook.io/otel-utils";
import { readFileSync } from "node:fs";
import path from "node:path";

export const DEFAULT_SERVICE_ID = "container-backup-restic";
export const DEFAULT_SCRIPT_PATH = "/usr/local/bin/container-backup-restic";

function optional(
  env: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
  const value = env[name];
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function parseJsonObject<T>(
  raw: string,
  variableName: string,
): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${variableName} must be valid JSON`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${variableName} must be a JSON object`);
  }
  return parsed as T;
}

function parseKeyValueList(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (trimmed === "") {
      continue;
    }
    const separator = trimmed.indexOf("=");
    const key = separator === -1 ? trimmed : trimmed.slice(0, separator);
    const value = separator === -1 ? "" : trimmed.slice(separator + 1);
    if (key.trim() === "") {
      continue;
    }
    let decoded = value.trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep the raw value when it is not percent-encoded
    }
    result[key.trim()] = decoded;
  }
  return result;
}

function resolveEndpoint(
  env: NodeJS.ProcessEnv,
  primaryName: string,
  specificName: string,
  baseName: string,
  signalPath: string,
): string | undefined {
  const primary = optional(env, primaryName);
  if (primary !== undefined) {
    return primary;
  }
  const specific = optional(env, specificName);
  if (specific !== undefined) {
    return specific;
  }
  const base = optional(env, baseName);
  if (base === undefined) {
    return undefined;
  }
  return `${base.replace(/\/+$/, "")}${signalPath}`;
}

function readPackageVersion(): string {
  try {
    const manifest = JSON.parse(
      readFileSync(path.resolve(__dirname, "../package.json"), "utf8"),
    ) as { version?: unknown };
    if (typeof manifest.version === "string" && manifest.version.trim() !== "") {
      return manifest.version.trim();
    }
  } catch {
    // fall back below
  }
  return "0.0.0";
}

export class Config implements ConfigOTelInterface {
  public SERVICE_ID: string;
  public VERSION: string;
  public SERVICE_INSTANCE_ID?: string;
  public DEPLOYMENT_ENVIRONMENT_NAME?: string;
  public OPENTELEMETRY_RESOURCE_ATTRIBUTES?: Record<
    string,
    ResourceAttributeValue
  >;
  public OPENTELEMETRY_TRACES_SAMPLER?: TraceSampler;
  public OPENTELEMETRY_TRACES_SAMPLER_ARG?: number | string;
  public OPENTELEMETRY_COLLECTOR_HTTP_TRACES?: string;
  public OPENTELEMETRY_COLLECTOR_HTTP_METRICS?: string;
  public OPENTELEMETRY_COLLECTOR_HTTP_LOGS?: string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_INTERVAL_SECONDS?: number | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_INTERVAL_SECONDS?:
    | number
    | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_MAX_QUEUE_SIZE?: number | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_MAX_BATCH_SIZE?: number | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_TIMEOUT_MILLIS?: number | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_INTERVAL_SECONDS?:
    | number
    | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_MAX_QUEUE_SIZE?:
    | number
    | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_MAX_BATCH_SIZE?:
    | number
    | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_TIMEOUT_MILLIS?:
    | number
    | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_TIMEOUT_MILLIS?:
    | number
    | string;
  public OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_CONCURRENCY_LIMIT?:
    | number
    | string;
  public OPENTELEMETRY_COLLECTOR_HTTP_HEADERS?: Record<string, string>;
  public OPENTELEMETRY_COLLECTOR_HTTP_TIMEOUT_MILLIS?: number | string;
  public OPENTELEMETRY_COLLECTOR_HTTP_COMPRESSION?: Compression;
  public OPENTELEMETRY_CONSOLE_LOG_MODE?: ConsoleLogMode;
  public OPENTELEMETRY_LOG_LEVEL?: LogLevel;
  public OPENTELEMETRY_DIAG_LOG_LEVEL?: DiagLogLevelName;
  public OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER?: string;

  public BACKUP_SCRIPT_PATH: string;
  public BACKUP_ROLE: string;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.SERVICE_ID =
      optional(env, "SERVICE_ID") ??
      optional(env, "OTEL_SERVICE_NAME") ??
      DEFAULT_SERVICE_ID;
    this.VERSION = optional(env, "VERSION") ?? readPackageVersion();
    this.SERVICE_INSTANCE_ID = optional(env, "SERVICE_INSTANCE_ID");
    this.DEPLOYMENT_ENVIRONMENT_NAME = optional(
      env,
      "DEPLOYMENT_ENVIRONMENT_NAME",
    );

    const resourceAttributesRaw = optional(
      env,
      "OPENTELEMETRY_RESOURCE_ATTRIBUTES",
    );
    if (resourceAttributesRaw !== undefined) {
      this.OPENTELEMETRY_RESOURCE_ATTRIBUTES = parseJsonObject<
        Record<string, ResourceAttributeValue>
      >(resourceAttributesRaw, "OPENTELEMETRY_RESOURCE_ATTRIBUTES");
    } else {
      const standardAttributes = optional(env, "OTEL_RESOURCE_ATTRIBUTES");
      if (standardAttributes !== undefined) {
        this.OPENTELEMETRY_RESOURCE_ATTRIBUTES =
          parseKeyValueList(standardAttributes);
      }
    }

    this.OPENTELEMETRY_TRACES_SAMPLER = optional(
      env,
      "OPENTELEMETRY_TRACES_SAMPLER",
    ) as TraceSampler | undefined;
    this.OPENTELEMETRY_TRACES_SAMPLER_ARG = optional(
      env,
      "OPENTELEMETRY_TRACES_SAMPLER_ARG",
    );

    this.OPENTELEMETRY_COLLECTOR_HTTP_LOGS = resolveEndpoint(
      env,
      "OPENTELEMETRY_COLLECTOR_HTTP_LOGS",
      "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
      "OTEL_EXPORTER_OTLP_ENDPOINT",
      "/v1/logs",
    );
    this.OPENTELEMETRY_COLLECTOR_HTTP_METRICS = resolveEndpoint(
      env,
      "OPENTELEMETRY_COLLECTOR_HTTP_METRICS",
      "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
      "OTEL_EXPORTER_OTLP_ENDPOINT",
      "/v1/metrics",
    );
    this.OPENTELEMETRY_COLLECTOR_HTTP_TRACES = resolveEndpoint(
      env,
      "OPENTELEMETRY_COLLECTOR_HTTP_TRACES",
      "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
      "OTEL_EXPORTER_OTLP_ENDPOINT",
      "/v1/traces",
    );

    this.OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_INTERVAL_SECONDS = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_INTERVAL_SECONDS",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_INTERVAL_SECONDS = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_INTERVAL_SECONDS",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_MAX_QUEUE_SIZE = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_MAX_QUEUE_SIZE",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_MAX_BATCH_SIZE = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_MAX_BATCH_SIZE",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_TIMEOUT_MILLIS = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_TIMEOUT_MILLIS",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_INTERVAL_SECONDS = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_INTERVAL_SECONDS",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_MAX_QUEUE_SIZE = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_MAX_QUEUE_SIZE",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_MAX_BATCH_SIZE = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_MAX_BATCH_SIZE",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_TIMEOUT_MILLIS = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_TRACES_TIMEOUT_MILLIS",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_TIMEOUT_MILLIS = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_TIMEOUT_MILLIS",
    );
    this.OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_CONCURRENCY_LIMIT = optional(
      env,
      "OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_CONCURRENCY_LIMIT",
    );

    const headersRaw = optional(env, "OPENTELEMETRY_COLLECTOR_HTTP_HEADERS");
    if (headersRaw !== undefined) {
      this.OPENTELEMETRY_COLLECTOR_HTTP_HEADERS = parseJsonObject<
        Record<string, string>
      >(headersRaw, "OPENTELEMETRY_COLLECTOR_HTTP_HEADERS");
    } else {
      const standardHeaders = optional(env, "OTEL_EXPORTER_OTLP_HEADERS");
      if (standardHeaders !== undefined) {
        this.OPENTELEMETRY_COLLECTOR_HTTP_HEADERS =
          parseKeyValueList(standardHeaders);
      }
    }

    this.OPENTELEMETRY_COLLECTOR_HTTP_TIMEOUT_MILLIS =
      optional(env, "OPENTELEMETRY_COLLECTOR_HTTP_TIMEOUT_MILLIS") ??
      optional(env, "OTEL_EXPORTER_OTLP_TIMEOUT");
    this.OPENTELEMETRY_COLLECTOR_HTTP_COMPRESSION = (optional(
      env,
      "OPENTELEMETRY_COLLECTOR_HTTP_COMPRESSION",
    ) ?? optional(env, "OTEL_EXPORTER_OTLP_COMPRESSION")) as
      | Compression
      | undefined;
    this.OPENTELEMETRY_CONSOLE_LOG_MODE = optional(
      env,
      "OPENTELEMETRY_CONSOLE_LOG_MODE",
    ) as ConsoleLogMode | undefined;
    this.OPENTELEMETRY_LOG_LEVEL = optional(
      env,
      "OPENTELEMETRY_LOG_LEVEL",
    ) as LogLevel | undefined;
    this.OPENTELEMETRY_DIAG_LOG_LEVEL = optional(
      env,
      "OPENTELEMETRY_DIAG_LOG_LEVEL",
    ) as DiagLogLevelName | undefined;
    this.OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER = optional(
      env,
      "OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER",
    );

    this.BACKUP_SCRIPT_PATH =
      optional(env, "BACKUP_SCRIPT_PATH") ?? DEFAULT_SCRIPT_PATH;
    this.BACKUP_ROLE = optional(env, "BACKUP_ROLE") ?? "";
  }
}
