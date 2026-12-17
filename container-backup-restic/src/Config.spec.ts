import { Config, DEFAULT_SCRIPT_PATH, DEFAULT_SERVICE_ID } from "./Config";

describe("Config", () => {
  it("uses defaults when no OpenTelemetry environment is set", () => {
    const config = new Config({});
    expect(config.SERVICE_ID).toBe(DEFAULT_SERVICE_ID);
    expect(config.VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_LOGS).toBeUndefined();
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_METRICS).toBeUndefined();
    expect(config.OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER).toBeUndefined();
    expect(config.BACKUP_SCRIPT_PATH).toBe(DEFAULT_SCRIPT_PATH);
    expect(config.BACKUP_ROLE).toBe("");
  });

  it("reads the cluster standard OPENTELEMETRY_* variables", () => {
    const config = new Config({
      SERVICE_ID: "custom-service",
      VERSION: "9.9.9",
      SERVICE_INSTANCE_ID: "pod-1",
      DEPLOYMENT_ENVIRONMENT_NAME: "production",
      OPENTELEMETRY_COLLECTOR_HTTP_LOGS: "http://collector:4318/v1/logs",
      OPENTELEMETRY_COLLECTOR_HTTP_METRICS: "http://collector:4318/v1/metrics",
      OPENTELEMETRY_COLLECTOR_HTTP_TRACES: "http://collector:4318/v1/traces",
      OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER: "token-123",
      OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_INTERVAL_SECONDS: "5",
      OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_INTERVAL_SECONDS: "10",
      OPENTELEMETRY_COLLECTOR_HTTP_TIMEOUT_MILLIS: "2000",
      OPENTELEMETRY_COLLECTOR_HTTP_COMPRESSION: "gzip",
      OPENTELEMETRY_CONSOLE_LOG_MODE: "fallback",
      OPENTELEMETRY_LOG_LEVEL: "debug",
      OPENTELEMETRY_DIAG_LOG_LEVEL: "warn",
      OPENTELEMETRY_COLLECTOR_HTTP_HEADERS: '{"X-Test":"value"}',
      OPENTELEMETRY_RESOURCE_ATTRIBUTES: '{"cluster":"homelab"}',
      BACKUP_ROLE: "backup",
      BACKUP_SCRIPT_PATH: "/custom/script",
    });

    expect(config.SERVICE_ID).toBe("custom-service");
    expect(config.VERSION).toBe("9.9.9");
    expect(config.SERVICE_INSTANCE_ID).toBe("pod-1");
    expect(config.DEPLOYMENT_ENVIRONMENT_NAME).toBe("production");
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_LOGS).toBe(
      "http://collector:4318/v1/logs",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_METRICS).toBe(
      "http://collector:4318/v1/metrics",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_TRACES).toBe(
      "http://collector:4318/v1/traces",
    );
    expect(config.OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER).toBe("token-123");
    expect(config.OPENTELEMETRY_COLLECTOR_EXPORT_LOGS_INTERVAL_SECONDS).toBe(
      "5",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_EXPORT_METRICS_INTERVAL_SECONDS).toBe(
      "10",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_TIMEOUT_MILLIS).toBe("2000");
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_COMPRESSION).toBe("gzip");
    expect(config.OPENTELEMETRY_CONSOLE_LOG_MODE).toBe("fallback");
    expect(config.OPENTELEMETRY_LOG_LEVEL).toBe("debug");
    expect(config.OPENTELEMETRY_DIAG_LOG_LEVEL).toBe("warn");
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_HEADERS).toEqual({
      "X-Test": "value",
    });
    expect(config.OPENTELEMETRY_RESOURCE_ATTRIBUTES).toEqual({
      cluster: "homelab",
    });
    expect(config.BACKUP_ROLE).toBe("backup");
    expect(config.BACKUP_SCRIPT_PATH).toBe("/custom/script");
  });

  it("falls back to standard OTEL_* variables", () => {
    const config = new Config({
      OTEL_SERVICE_NAME: "otel-service",
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318/",
      OTEL_EXPORTER_OTLP_HEADERS:
        "Authorization=Bearer%20abc,X-Scope=test",
      OTEL_RESOURCE_ATTRIBUTES: "cluster=homelab,team=platform",
      OTEL_EXPORTER_OTLP_TIMEOUT: "1500",
      OTEL_EXPORTER_OTLP_COMPRESSION: "none",
    });

    expect(config.SERVICE_ID).toBe("otel-service");
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_LOGS).toBe(
      "http://collector:4318/v1/logs",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_METRICS).toBe(
      "http://collector:4318/v1/metrics",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_TRACES).toBe(
      "http://collector:4318/v1/traces",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_HEADERS).toEqual({
      Authorization: "Bearer abc",
      "X-Scope": "test",
    });
    expect(config.OPENTELEMETRY_RESOURCE_ATTRIBUTES).toEqual({
      cluster: "homelab",
      team: "platform",
    });
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_TIMEOUT_MILLIS).toBe("1500");
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_COMPRESSION).toBe("none");
  });

  it("prefers OPENTELEMETRY_* variables over OTEL_* fallbacks", () => {
    const config = new Config({
      OPENTELEMETRY_COLLECTOR_HTTP_LOGS: "http://primary/logs",
      OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER: "primary-token",
      OPENTELEMETRY_COLLECTOR_HTTP_HEADERS: '{"Authorization":"Bearer json"}',
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://fallback/logs",
      OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer fallback",
      SERVICE_ID: "primary-service",
      OTEL_SERVICE_NAME: "fallback-service",
    });

    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_LOGS).toBe(
      "http://primary/logs",
    );
    expect(config.OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER).toBe(
      "primary-token",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_HEADERS).toEqual({
      Authorization: "Bearer json",
    });
    expect(config.SERVICE_ID).toBe("primary-service");
  });

  it("uses signal-specific standard endpoints over the base endpoint", () => {
    const config = new Config({
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318",
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "http://metrics:4318/custom",
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://logs:4318/v1/logs",
    });

    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_METRICS).toBe(
      "http://metrics:4318/custom",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_LOGS).toBe(
      "http://logs:4318/v1/logs",
    );
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_TRACES).toBe(
      "http://collector:4318/v1/traces",
    );
  });

  it("treats empty values as unset", () => {
    const config = new Config({
      SERVICE_ID: "  ",
      OPENTELEMETRY_COLLECTOR_HTTP_LOGS: "",
      BACKUP_ROLE: " ",
    });
    expect(config.SERVICE_ID).toBe(DEFAULT_SERVICE_ID);
    expect(config.OPENTELEMETRY_COLLECTOR_HTTP_LOGS).toBeUndefined();
    expect(config.BACKUP_ROLE).toBe("");
  });

  it.each([
    "OPENTELEMETRY_COLLECTOR_HTTP_HEADERS",
    "OPENTELEMETRY_RESOURCE_ATTRIBUTES",
  ])("rejects invalid JSON in %s", (variableName) => {
    expect(
      () => new Config({ [variableName]: "{not-json" }),
    ).toThrow(`${variableName} must be valid JSON`);
    expect(() => new Config({ [variableName]: "[]" })).toThrow(
      `${variableName} must be a JSON object`,
    );
  });
});
