beforeEach(() => {
  const exactKeys = new Set([
    "SERVICE_ID",
    "VERSION",
    "SERVICE_INSTANCE_ID",
    "DEPLOYMENT_ENVIRONMENT_NAME",
  ]);
  for (const key of Object.keys(process.env)) {
    if (
      exactKeys.has(key) ||
      key.startsWith("OPENTELEMETRY_") ||
      key.startsWith("OTEL_") ||
      key.startsWith("BACKUP_")
    ) {
      delete process.env[key];
    }
  }
});
