import type {
  WebhookManager,
  WebhookEvent,
  WebhookVerificationContext,
} from "../webhooks/index.js";
import { ValidationError, WebhookVerificationError } from "../errors/index.js";
import { classifyC2BCallback } from "../utils/index.js";
import type { MpesaApiClient } from "../client/client.js";
import { VERSION } from "../environment.js";

export interface MpesaWebhookOptions {
  webhookManager: WebhookManager;
  path?: string;
  verifySignature?: boolean;
  secret?: string;
  header?: string;
  algorithm?: string;
  mpesaClient?: MpesaApiClient;
  healthPath?: string;
}

function readHeader(headers: unknown, name?: string): string | undefined {
  if (!name || !headers || typeof headers !== "object") return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue;
    if (Array.isArray(value)) return value[0] === undefined ? undefined : String(value[0]);
    return value === undefined || value === null ? undefined : String(value);
  }
  return undefined;
}

export function createExpressMiddleware(
  options: MpesaWebhookOptions,
) {
  const webhookPath = options.path ?? "/mpesa/webhook";
  const healthPath = options.healthPath ?? "/mpesa/health";

  // Verification is an internal SDK policy and remains enabled by default.
  // An explicit opt-out is the only way to bypass this boundary.
  const verify =
    options.verifySignature ?? options.webhookManager.isVerificationEnabled ?? true;

  return async (req: any, res: any, next: any): Promise<void> => {
    if (options.mpesaClient && req.method === "GET" && req.path === healthPath) {
      let tokenOk = false;
      try {
        await options.mpesaClient.getAccessToken();
        tokenOk = true;
      } catch {
        tokenOk = false;
      }
      const status = tokenOk ? "healthy" : "degraded";
      const statusCode = tokenOk ? 200 : 503;
      res.status(statusCode).json({
        status,
        version: VERSION,
        timestamp: new Date().toISOString(),
        uptime: `${Math.floor(process.uptime())}s`,
        nodeVersion: process.version,
        tokenOk,
      });
      return;
    }

    if (req.path !== webhookPath) {
      return next();
    }

    if (req.method !== "POST") {
      return next();
    }

    try {
      let context: WebhookVerificationContext | undefined;
      if (verify) {
        // Fail closed over raw bytes only. Re-serializing req.body would not
        // preserve the bytes that the integrator's check value covers.
        context = {
          rawBody: typeof req.rawBody === "string" ? req.rawBody : "",
          checkValue: readHeader(req.headers, options.header ?? options.webhookManager.checkValueHeader) ?? "",
          secret: options.secret,
          header: options.header,
          algorithm: options.algorithm,
        };
        try {
          options.webhookManager.verifyWebhookRequest(context);
        } catch (error) {
          if (error instanceof WebhookVerificationError) {
            res.status(401).json({ error: "Webhook authenticity verification failed" });
            return;
          }
          throw error;
        }
      }

      const body = req.body;
      let event: WebhookEvent;

      if (body.Body?.stkCallback) {
        event = { type: "stk:callback", payload: body };
      } else if (body.Result?.ResultParameters?.ResultParameter) {
        const resultParams = body.Result.ResultParameters.ResultParameter;
        const hasAccountBalance = resultParams.some(
          (p: { Key: string }) => p.Key === "AccountBalance",
        );
        const hasTransactionStatus = resultParams.some(
          (p: { Key: string }) => p.Key === "TransactionStatus",
        );
        const keys = new Set(resultParams.map((p: { Key: string }) => p.Key));

        if (hasAccountBalance) {
          event = { type: "account:balance", payload: body };
        } else if (hasTransactionStatus) {
          event = { type: "transaction:status", payload: body };
        } else if (
          keys.has("B2BRecipientPartyPublicName") ||
          keys.has("B2BSenderPartyPublicName") ||
          keys.has("DebitPartyAffectedAccountBalance")
        ) {
          event = { type: "b2b:result", payload: body };
        } else if (keys.has("OriginalTransactionID")) {
          event = { type: "reversal:result", payload: body };
        } else {
          event = { type: "b2c:result", payload: body };
        }
      } else if (body.TransactionType) {
        try {
          // Classify by typed shape, not `TransID` presence: validation
          // callbacks also carry a `TransID` (FR-08, AC-12).
          event = { type: classifyC2BCallback(body), payload: body };
        } catch (error) {
          if (error instanceof ValidationError) {
            res.status(400).json({ error: "Ambiguous C2B callback payload" });
            return;
          }
          throw error;
        }
      } else {
        res.status(400).json({ error: "Unknown webhook event type" });
        return;
      }

      // Verification (or an explicit opt-out) already happened at this ingress
      // point. Dispatch through the admitted-event path so an explicit opt-out
      // on the manager is not silently re-applied by handleEvent().
      await options.webhookManager.dispatchVerifiedEvent(event);
      res.status(200).json({ received: true });
    } catch (error) {
      next(error);
    }
  };
}
