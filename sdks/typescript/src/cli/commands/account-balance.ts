import { Command } from "commander";
import { MpesaApiClient } from "../../client/client.js";
import { scrubOutput, scrubSecrets } from "../../utils/index.js";
import { requireSecret, resolveSecrets } from "../secrets.js";

export const accountBalanceCommand = new Command("account-balance")
  .description("Query account balance")
  .option("--consumer-key <key>", "M-Pesa consumer key (or DARAJA_CONSUMER_KEY)")
  .option("--consumer-secret <secret>", "M-Pesa consumer secret (or DARAJA_CONSUMER_SECRET)")
  .option("--secrets-file <path>", "JSON file with consumerKey/consumerSecret/securityCredential")
  .option("--secrets-stdin", "Read the JSON secrets document from stdin")
  .requiredOption("--shortcode <code>", "Organization shortcode", parseInt)
  .requiredOption("--initiator <name>", "API initiator name")
  .option("--credential <cred>", "Security credential (or DARAJA_SECURITY_CREDENTIAL)")
  .option("--env <environment>", "sandbox or production", "sandbox")
  .option("--identifier-type <type>", "Identifier type", "4")
  .option("--timeout <url>", "Queue timeout URL", "https://example.com/timeout")
  .option("--result <url>", "Result URL", "https://example.com/result")
  .action(async (opts: {
    consumerKey?: string; consumerSecret?: string; secretsFile?: string; secretsStdin?: boolean;
    shortcode: number; initiator: string; credential?: string; env: string;
    identifierType: string; timeout: string; result: string;
  }) => {
    try {
      const secrets = resolveSecrets(opts, opts);
      const consumerKey = requireSecret(
        secrets.consumerKey, "Consumer key", "consumerKey", "--consumer-key",
      );
      const consumerSecret = requireSecret(
        secrets.consumerSecret, "Consumer secret", "consumerSecret", "--consumer-secret",
      );
      const credential = requireSecret(
        secrets.credential, "Security credential", "credential", "--credential",
      );
      const client = new MpesaApiClient({
        consumerKey,
        consumerSecret,
        environment: opts.env as "sandbox" | "production",
        initiatorName: opts.initiator,
        securityCredential: credential,
      });
      const result = await client.post("/mpesa/accountbalance/v1/query", {
        Initiator: opts.initiator,
        SecurityCredential: credential,
        CommandID: "AccountBalance",
        PartyA: opts.shortcode,
        IdentifierType: parseInt(opts.identifierType, 10),
        Remarks: "CLI balance query",
        QueueTimeOutURL: opts.timeout,
        ResultURL: opts.result,
      });
      console.log(JSON.stringify(scrubOutput(result), null, 2));
    } catch (err: unknown) {
      const msg = scrubSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ level: "ERROR", service: "mpesa-sdk", message: "Account balance query failed", error: msg }));
      process.exit(1);
    }
  });
