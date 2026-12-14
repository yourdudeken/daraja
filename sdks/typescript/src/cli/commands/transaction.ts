import { Command } from "commander";
import { MpesaApiClient } from "../../client/client.js";
import { scrubOutput, scrubSecrets } from "../../utils/index.js";
import { requireSecret, resolveSecrets } from "../secrets.js";

export const transactionStatusCommand = new Command("transaction-status")
  .description("Query transaction status")
  .option("--consumer-key <key>", "M-Pesa consumer key (or DARAJA_CONSUMER_KEY)")
  .option("--consumer-secret <secret>", "M-Pesa consumer secret (or DARAJA_CONSUMER_SECRET)")
  .option("--secrets-file <path>", "JSON file with consumerKey/consumerSecret/securityCredential")
  .option("--secrets-stdin", "Read the JSON secrets document from stdin")
  .requiredOption("--shortcode <code>", "Organization shortcode", parseInt)
  .requiredOption("--transaction-id <id>", "M-Pesa transaction ID to query")
  .requiredOption("--initiator <name>", "API initiator name")
  .option("--credential <cred>", "Security credential (or DARAJA_SECURITY_CREDENTIAL)")
  .option("--env <environment>", "sandbox or production", "sandbox")
  .option("--identifier-type <type>", "Identifier type (1=MSISDN, 2=Till, 4=Shortcode)", "4")
  .option("--timeout <url>", "Queue timeout URL", "https://example.com/timeout")
  .option("--result <url>", "Result URL", "https://example.com/result")
  .action(async (opts: {
    consumerKey?: string; consumerSecret?: string; secretsFile?: string; secretsStdin?: boolean;
    shortcode: number; transactionId: string; initiator: string; credential?: string;
    env: string; identifierType: string; timeout: string; result: string;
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
      const result = await client.post("/mpesa/transactionstatus/v1/query", {
        Initiator: opts.initiator,
        SecurityCredential: credential,
        CommandID: "TransactionStatusQuery",
        TransactionID: opts.transactionId,
        PartyA: opts.shortcode,
        IdentifierType: parseInt(opts.identifierType, 10),
        Remarks: "CLI query",
        QueueTimeOutURL: opts.timeout,
        ResultURL: opts.result,
      });
      console.log(JSON.stringify(scrubOutput(result), null, 2));
    } catch (err: unknown) {
      const msg = scrubSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ level: "ERROR", service: "mpesa-sdk", message: "Transaction status query failed", error: msg }));
      process.exit(1);
    }
  });
