import { Command } from "commander";
import { MpesaApiClient } from "../../client/client.js";
import { scrubSecrets } from "../../utils/index.js";
import { requireSecret, resolveSecrets } from "../secrets.js";

export const healthCommand = new Command("health")
  .description("Check API health by acquiring a test token")
  .option("--consumer-key <key>", "M-Pesa consumer key (or DARAJA_CONSUMER_KEY)")
  .option("--consumer-secret <secret>", "M-Pesa consumer secret (or DARAJA_CONSUMER_SECRET)")
  .option("--secrets-file <path>", "JSON file with consumerKey/consumerSecret")
  .option("--secrets-stdin", "Read the JSON secrets document from stdin")
  .option("--env <environment>", "sandbox or production", "sandbox")
  .action(async (opts: {
    consumerKey?: string; consumerSecret?: string;
    secretsFile?: string; secretsStdin?: boolean; env: string;
  }) => {
    const start = Date.now();
    try {
      const secrets = resolveSecrets(opts, opts);
      const consumerKey = requireSecret(
        secrets.consumerKey, "Consumer key", "consumerKey", "--consumer-key",
      );
      const consumerSecret = requireSecret(
        secrets.consumerSecret, "Consumer secret", "consumerSecret", "--consumer-secret",
      );
      const client = new MpesaApiClient({
        consumerKey,
        consumerSecret,
        environment: opts.env as "sandbox" | "production",
      });
      await client.getAccessToken();
      const latency = Date.now() - start;
      console.log(JSON.stringify({
        status: "healthy",
        environment: opts.env,
        latency_ms: latency,
        timestamp: new Date().toISOString(),
      }, null, 2));
    } catch (err: unknown) {
      const msg = scrubSecrets(err instanceof Error ? err.message : String(err));
      console.log(JSON.stringify({
        status: "unhealthy",
        environment: opts.env,
        error: msg,
        timestamp: new Date().toISOString(),
      }, null, 2));
      process.exit(1);
    }
  });
