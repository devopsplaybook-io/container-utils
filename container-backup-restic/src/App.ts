import {
  shutdownAll,
  StandardLogger,
  StandardMeter,
} from "@devopsplaybook.io/otel-utils";
import { Config } from "./Config";
import { OperationMetrics, OperationTracker } from "./Metrics";
import { BackupScriptRunner, ModuleScriptLogger } from "./Runner";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function main(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv.slice(2),
): Promise<number> {
  let config: Config;
  try {
    config = new Config(env);
  } catch (error) {
    console.error(
      `[error] [backup] Invalid OpenTelemetry configuration: ${errorMessage(error)}`,
    );
    return 1;
  }
  const standardLogger = new StandardLogger();
  let standardMeter: StandardMeter | undefined;
  let logger: ModuleScriptLogger | undefined;

  try {
    await standardLogger.initOTel(config);
    const role = config.BACKUP_ROLE || argv[0] || "";
    const attributes: Record<string, string> = {};
    if (role !== "") {
      attributes["backup.role"] = role;
    }
    logger = new ModuleScriptLogger(
      standardLogger.createModuleLogger("backup", attributes),
    );

    standardMeter = new StandardMeter(config);
    const metrics = new OperationMetrics(standardMeter);
    const tracker = new OperationTracker(metrics);

    const runner = new BackupScriptRunner({
      scriptPath: config.BACKUP_SCRIPT_PATH,
      args: argv,
      env,
      logger,
      tracker,
    });

    const signalHandlers: Array<[NodeJS.Signals, () => void]> = [];
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
      const handler = (): void => runner.stop(signal);
      process.on(signal, handler);
      signalHandlers.push([signal, handler]);
    }

    try {
      const exitCode = await runner.run();
      await shutdownAll([standardLogger, standardMeter]);
      return exitCode;
    } finally {
      for (const [signal, handler] of signalHandlers) {
        process.removeListener(signal, handler);
      }
    }
  } catch (error) {
    const message = errorMessage(error);
    if (logger) {
      logger.error(`Backup wrapper failed: ${message}`, {
        source: "wrapper",
      });
    } else {
      console.error(`[error] [backup] Backup wrapper failed: ${message}`);
    }
    await shutdownAll(
      standardMeter ? [standardLogger, standardMeter] : [standardLogger],
    );
    return 1;
  }
}

if (require.main === module) {
  main()
    .then((exitCode) => process.exit(exitCode))
    .catch((error) => {
      console.error(
        `[error] [backup] Backup wrapper failed: ${errorMessage(error)}`,
      );
      process.exit(1);
    });
}
