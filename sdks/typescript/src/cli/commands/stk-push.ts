import { Command } from "commander";
import { MpesaApiClient } from "../../client/client.js";
import { resolveStkAuthValues } from "../../utils/index.js";

export const stkPushCommand = new Command("stk-push")
  .description("Send STK Push payment request")
  .requiredOption("--consumer-key <key>", "M-Pesa consumer key")
  .requiredOption("--consumer-secret <secret>", "M-Pesa consumer secret")
  .requiredOption("--shortcode <code>", "Business shortcode", parseInt)
  .option("--passkey <key>", "M-Pesa passkey (or supply --password and --timestamp)")
  .option("--password <password>", "Explicit STK Password (requires --timestamp)")
  .option("--timestamp <timestamp>", "Explicit STK Timestamp (requires --password)")
  .requiredOption("--phone <number>", "Customer phone number (2547XXXXXXXX)", parseInt)
  .requiredOption("--amount <amount>", "Transaction amount", parseInt)
  .option("--env <environment>", "sandbox or production", "sandbox")
  .option("--callback <url>", "Callback URL", "https://example.com/callback")
  .option("--reference <ref>", "Account reference", "cli-test")
  .option("--description <desc>", "Transaction description", "CLI payment")
  .action(async (opts: {
    consumerKey: string; consumerSecret: string; shortcode: number;
    passkey?: string; password?: string; timestamp?: string;
    phone: number; amount: number; env: string; callback: string;
    reference: string; description: string;
  }) => {
    const client = new MpesaApiClient({
      consumerKey: opts.consumerKey,
      consumerSecret: opts.consumerSecret,
      environment: opts.env as "sandbox" | "production",
      passkey: opts.passkey,
    });
    try {
      const auth = resolveStkAuthValues(
        opts.shortcode,
        opts.password,
        opts.timestamp,
        opts.passkey,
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
      console.log(JSON.stringify(result, null, 2));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const errorType = err instanceof Error ? err.name : "Error";
      console.error(JSON.stringify({ level: "ERROR", service: "mpesa-sdk", message: "STK Push failed", errorType, error: msg }));
      process.exit(1);
    }
  });

export const stkQueryCommand = new Command("stk-query")
  .description("Query STK Push status")
  .requiredOption("--consumer-key <key>", "M-Pesa consumer key")
  .requiredOption("--consumer-secret <secret>", "M-Pesa consumer secret")
  .requiredOption("--shortcode <code>", "Business shortcode", parseInt)
  .option("--passkey <key>", "M-Pesa passkey (or supply --password and --timestamp)")
  .option("--password <password>", "Explicit STK Password (requires --timestamp)")
  .option("--timestamp <timestamp>", "Explicit STK Timestamp (requires --password)")
  .requiredOption("--checkout-id <id>", "CheckoutRequestID from STK push")
  .option("--env <environment>", "sandbox or production", "sandbox")
  .action(async (opts: {
    consumerKey: string; consumerSecret: string; shortcode: number;
    passkey?: string; password?: string; timestamp?: string;
    checkoutId: string; env: string;
  }) => {
    const client = new MpesaApiClient({
      consumerKey: opts.consumerKey,
      consumerSecret: opts.consumerSecret,
      environment: opts.env as "sandbox" | "production",
      passkey: opts.passkey,
    });
    try {
      const auth = resolveStkAuthValues(
        opts.shortcode,
        opts.password,
        opts.timestamp,
        opts.passkey,
      );
      const result = await client.post("/mpesa/stkpushquery/v1/query", {
        BusinessShortCode: opts.shortcode,
        Password: auth.Password,
        Timestamp: auth.Timestamp,
        CheckoutRequestID: opts.checkoutId,
      });
      console.log(JSON.stringify(result, null, 2));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const errorType = err instanceof Error ? err.name : "Error";
      console.error(JSON.stringify({ level: "ERROR", service: "mpesa-sdk", message: "STK Query failed", errorType, error: msg }));
      process.exit(1);
    }
  });
