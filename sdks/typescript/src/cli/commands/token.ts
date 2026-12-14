import { Command } from "commander";
import { MpesaApiClient } from "../../client/client.js";
import { scrubSecrets } from "../../utils/index.js";
import { requireSecret, resolveSecrets } from "../secrets.js";

export const tokenCommand = new Command("token")
  .description("Generate OAuth access token")
  .option("--consumer-key <key>", "M-Pesa consumer key (or DARAJA_CONSUMER_KEY)")
  .option("--consumer-secret <secret>", "M-Pesa consumer secret (or DARAJA_CONSUMER_SECRET)")
  .option("--secrets-file <path>", "JSON file with consumerKey/consumerSecret")
  .option("--secrets-stdin", "Read the JSON secrets document from stdin")
  .option("--show-token", "Print the bearer token (off by default)")
  .option("--env <environment>", "sandbox or production", "sandbox")
  .action(async (opts: {
    consumerKey?: string; consumerSecret?: string;
    secretsFile?: string; secretsStdin?: boolean; showToken?: boolean; env: string;
  }) => {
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
      const token = await client.getAccessToken();
      // Bearer tokens are printed only when the operator explicitly opts in.
      if (opts.showToken) {
        console.log(JSON.stringify({ access_token: token, environment: opts.env }, null, 2));
      } else {
        console.log(JSON.stringify({ environment: opts.env, token_received: true }, null, 2));
      }
    } catch (err: unknown) {
      const msg = scrubSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ level: "ERROR", service: "mpesa-sdk", message: "Failed to acquire token", error: msg }));
      process.exit(1);
    }
  });
