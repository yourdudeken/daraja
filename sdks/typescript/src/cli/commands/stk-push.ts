import { Command } from "commander";
import { MpesaApiClient } from "../../client/client.js";
import { scrubOutput } from "../../utils/index.js";
import { MpesaError, ValidationError } from "../../errors/index.js";
import { resolveStkAuthValues, Validation } from "../../utils/index.js";
import { requireSecret, resolveSecrets } from "../secrets.js";

function parseIntegerOption(value: string): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : NaN;
}

function stkErrorPayload(message: string, err: unknown): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    level: "ERROR",
    service: "mpesa-sdk",
    message,
    errorType: err instanceof Error ? err.name : "Error",
    // Validation errors are field-only; provider messages may contain response-body text.
    error: err instanceof ValidationError ? err.message : "Request failed",
  };
  if (err instanceof MpesaError && err.requestId) {
    payload.requestId = err.requestId;
  }
  return payload;
}

export const stkPushCommand = new Command("stk-push")
  .description("Send STK Push payment request")
  .option("--consumer-key <key>", "M-Pesa consumer key (or DARAJA_CONSUMER_KEY)")
  .option("--consumer-secret <secret>", "M-Pesa consumer secret (or DARAJA_CONSUMER_SECRET)")
  .option("--secrets-file <path>", "JSON file with consumerKey/consumerSecret/passkey/password")
  .option("--secrets-stdin", "Read the JSON secrets document from stdin")
  .requiredOption("--shortcode <code>", "Business shortcode", (value) => parseIntegerOption(value))
  .option("--passkey <key>", "M-Pesa passkey (or supply --password and --timestamp)")
  .option("--password <password>", "Explicit STK Password (requires --timestamp)")
  .option("--timestamp <timestamp>", "Explicit STK Timestamp (requires --password)")
  .requiredOption("--phone <number>", "Customer phone number (2547XXXXXXXX)", (value) => parseIntegerOption(value))
  .requiredOption("--amount <amount>", "Transaction amount", (value) => parseIntegerOption(value))
  .option("--env <environment>", "sandbox or production", "sandbox")
  .option("--callback <url>", "Callback URL", "https://example.com/callback")
  .option("--reference <ref>", "Account reference", "cli-test")
  .option("--description <desc>", "Transaction description", "CLI payment")
  .action(async (opts: {
    consumerKey?: string; consumerSecret?: string; secretsFile?: string; secretsStdin?: boolean;
    shortcode: number; passkey?: string; password?: string; timestamp?: string;
    phone: number; amount: number; env: string; callback: string;
    reference: string; description: string;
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
        passkey: secrets.passkey,
      });
      Validation.positiveNumber(opts.shortcode, "BusinessShortCode");
      Validation.positiveNumber(opts.phone, "PhoneNumber");
      Validation.positiveNumber(opts.amount, "Amount");
      const auth = resolveStkAuthValues(
        opts.shortcode,
        secrets.password,
        opts.timestamp,
        secrets.passkey,
      );
      const result = await client.post("/mpesa/stkpush/v1/processrequest", {
        BusinessShortCode: opts.shortcode,
        TransactionType: "CustomerPayBillOnline",
        Amount: opts.amount,
        PartyA: opts.phone,
        PartyB: opts.shortcode,
        PhoneNumber: opts.phone,
        CallBackURL: opts.callback,
        AccountReference: opts.reference,
        TransactionDesc: opts.description,
        Password: auth.Password,
        Timestamp: auth.Timestamp,
      });
      console.log(JSON.stringify(scrubOutput(result), null, 2));
    } catch (err: unknown) {
      console.error(JSON.stringify(stkErrorPayload("STK Push failed", err)));
      process.exit(1);
    }
  });

export const stkQueryCommand = new Command("stk-query")
  .description("Query STK Push status")
  .option("--consumer-key <key>", "M-Pesa consumer key (or DARAJA_CONSUMER_KEY)")
  .option("--consumer-secret <secret>", "M-Pesa consumer secret (or DARAJA_CONSUMER_SECRET)")
  .option("--secrets-file <path>", "JSON file with consumerKey/consumerSecret/passkey/password")
  .option("--secrets-stdin", "Read the JSON secrets document from stdin")
  .requiredOption("--shortcode <code>", "Business shortcode", (value) => parseIntegerOption(value))
  .option("--passkey <key>", "M-Pesa passkey (or supply --password and --timestamp)")
  .option("--password <password>", "Explicit STK Password (requires --timestamp)")
  .option("--timestamp <timestamp>", "Explicit STK Timestamp (requires --password)")
  .requiredOption("--checkout-id <id>", "CheckoutRequestID from STK push")
  .option("--env <environment>", "sandbox or production", "sandbox")
  .action(async (opts: {
    consumerKey?: string; consumerSecret?: string; secretsFile?: string; secretsStdin?: boolean;
    shortcode: number; passkey?: string; password?: string; timestamp?: string;
    checkoutId: string; env: string;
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
        passkey: secrets.passkey,
      });
      Validation.positiveNumber(opts.shortcode, "BusinessShortCode");
      const auth = resolveStkAuthValues(
        opts.shortcode,
        secrets.password,
        opts.timestamp,
        secrets.passkey,
      );
      const result = await client.post("/mpesa/stkpushquery/v1/query", {
        BusinessShortCode: opts.shortcode,
        Password: auth.Password,
        Timestamp: auth.Timestamp,
        CheckoutRequestID: opts.checkoutId,
      });
      console.log(JSON.stringify(scrubOutput(result), null, 2));
    } catch (err: unknown) {
      console.error(JSON.stringify(stkErrorPayload("STK Query failed", err)));
      process.exit(1);
    }
  });
