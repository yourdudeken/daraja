# STK Push Callback

When an STK Push completes (or fails), Safaricom POSTs a JSON payload to the `CallBackURL` you provided in the original request.

## Payload Structure

```json
{
  "Body": {
    "stkCallback": {
      "MerchantRequestID": "22971-34832861-1",
      "CheckoutRequestID": "ws_CO_19102016502834832861",
      "ResultCode": 0,
      "ResultDesc": "The service request is processed successfully.",
      "CallbackMetadata": {
        "Item": [
          { "Name": "Amount", "Value": 100 },
          { "Name": "MpesaReceiptNumber", "Value": "QHK31B9Z1U" },
          { "Name": "TransactionDate", "Value": "20231019150028" },
          { "Name": "PhoneNumber", "Value": "254712345678" }
        ]
      }
    }
  }
}
```

**Fields:**

| Field | Type | Description |
|---|---|---|
| `MerchantRequestID` | string | Unique ID for the original STK Push request |
| `CheckoutRequestID` | string | Unique ID for the checkout session |
| `ResultCode` | int | `0` = success; any other value = failure |
| `ResultDesc` | string | Human-readable description of the result |
| `CallbackMetadata.Item` | array | Key/value metadata (only present on success) |

Common `CallbackMetadata` item names: `Amount`, `MpesaReceiptNumber`, `TransactionDate`, `PhoneNumber`.

## SDK Examples

### Python

```python
from daraja import Mpesa, STKCallbackPayload

mpesa = Mpesa({"consumer_key": "…", "consumer_secret": "…", "passkey": "…"})

# Option 1: use the webhook manager
from daraja.webhooks import WebhookManager

manager = WebhookManager()
manager.on("stk:callback", lambda event, payload: handle_stk(payload))

parsed = manager.parse_stk_callback(raw_body)
# Returns: {"success": True, "merchant_request_id": "…", "checkout_request_id": "…",
#           "result_code": 0, "result_description": "…", "amount": Decimal("100"),
#           "receipt_number": "QHK31B9Z1U", "transaction_date": "20231019150028",
#           "phone_number": "254712345678"}
```

The `on` method accepts an event type string and a handler callable `(event_type: str, payload: Any) -> None`. The `parse_stk_callback` method accepts a raw `dict` body and returns a flattened dict.

### TypeScript

```typescript
import { Mpesa } from "daraja-sdk-ts";

const mpesa = new Mpesa({ consumerKey: "…", consumerSecret: "…" });

// Option 1: use the webhook manager
mpesa.webhooks.on("stk:callback", (event) => {
  const result = event.payload.Body.stkCallback;
  console.log(result.MerchantRequestID, result.ResultCode);
});

// Option 2: use the static parser directly
const parsed = mpesa.webhooks.parseSTKCallback(rawBody);
// Returns: { success: true, merchantRequestId: "…", checkoutRequestId: "…",
//            resultCode: 0, resultDescription: "…", amount: "100",
//            receiptNumber: "QHK31B9Z1U", transactionDate: "…", phoneNumber: "…" }
```

The `on` method accepts a `WebhookEvent["type"]` string and a `WebhookHandler` callback `(event: WebhookEvent) => unknown | Promise<unknown>`. The static `STKPushService.parseCallback` and the manager's `parseSTKCallback` both return an `STKCallbackResult`.

## Callback authenticity

Callback authenticity is an **internal SDK policy**, not a claim about a
Safaricom-native signature scheme. Verification is enabled by default. Configure
the secret, check-value header, and algorithm explicitly; the SDK never assumes a
canonical header name or algorithm.

```python
# Python
manager = WebhookManager(
    secret=SHARED_SECRET,
    header="x-internal-callback-check",
    algorithm="hmac-sha256",
)
raw_body = request.get_data(as_text=True)
check_value = request.headers.get("x-internal-callback-check", "")
manager.emit("stk:callback", payload, WebhookVerificationContext(raw_body, check_value))
```

```typescript
// TypeScript
const mpesa = new Mpesa({
  consumerKey,
  consumerSecret,
  webhookSecret: SHARED_SECRET,
  webhookHeader: "x-internal-callback-check",
  webhookAlgorithm: "hmac-sha256",
});
```

Middleware reads the configured header from the request and verifies the check
value over the exact raw bytes. A missing policy value, missing raw body or check
value, unsupported algorithm, or mismatch rejects with `401` before any handler
runs. Direct `emit`/`handleEvent` calls without a verification context are
rejected while verification is enabled; use the low-level
`verify_signature` / `verifySignature` helpers only for explicit checks.
