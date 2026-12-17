#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";

const port = Number(process.argv[2] ?? "4318");
const outputDir = process.argv[3] ?? "otel-capture";
const exitAfter = Number(process.env.OTLP_CAPTURE_EXIT_AFTER ?? "0");
mkdirSync(outputDir, { recursive: true });

let counter = 0;
const server = http.createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const url = request.url ?? "/";
    if (request.method === "POST" && url.startsWith("/v1/")) {
      const body = Buffer.concat(chunks);
      counter += 1;
      const signalName =
        url
          .slice("/v1/".length)
          .replace(/[^a-zA-Z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "") || "unknown";
      const base = `${String(counter).padStart(3, "0")}-${signalName}`;
      writeFileSync(
        path.join(outputDir, `${base}.meta.json`),
        JSON.stringify(
          {
            method: request.method,
            url,
            headers: request.headers,
            bodyLength: body.length,
          },
          null,
          2,
        ),
      );
      writeFileSync(path.join(outputDir, `${base}.body`), body);
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
    if (exitAfter > 0 && counter >= exitAfter) {
      setTimeout(() => {
        server.close(() => process.exit(0));
        server.closeAllConnections?.();
      }, 50);
    }
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(
    `OTLP capture server listening on 127.0.0.1:${port} -> ${outputDir}`,
  );
});

const shutdown = () => {
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 1000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
