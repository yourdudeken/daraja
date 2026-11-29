# B2B Express Checkout Callback

When a B2B Express Checkout transaction completes, Safaricom POSTs a callback to the `callbackUrl` you provided in the request.

## Payload Structure

```json
{
  "resultCode": "0",
  "resultDesc": "Success",
  "amount": "100",
  "requestId": "b2bexpress-req-001",
  "transactionId": "QHK31B9Z1U",
  "status": "completed",
  "paymentReference": "INV-12345",
  "conversationID": "AG_20231019_00000000000000000000000001"
}
```

**Fields:**

| Field | Type | Description |
|---|---|---|
| `resultCode` | string | `"0"` = success |
| `resultDesc` | string | Human-readable result description |
| `amount` | string | Transaction amount |
| `requestId` | string | Request reference ID from the original request |
| `transactionId` | string | M-Pesa transaction ID (may be absent on failure) |
| `status` | string | Transaction status (e.g. `"completed"`, may be absent) |
| `paymentReference` | string | Payment reference (optional) |
| `conversationID` | string | Safaricom conversation ID (optional) |

Note: Unlike other Daraja callbacks, B2B Express uses **camelCase** field names.

## SDK Examples

### Python

```python
from daraja import Mpesa
from daraja.webhooks import WebhookManager

mpesa = Mpesa({"consumer_key": "…", "consumer_secret": "…"})

manager = WebhookManager()

# Register handler
manager.on("b2b_express:callback", lambda event, payload: handle_b2b_express(payload))

# Parse using the service-level static method
from daraja.services import B2BExpressService

parsed = B2BExpressService.parse_callback(raw_body)
# Returns: {"success": True, "resultCode": "0", "resultDescription": "Success",
#           "requestId": "b2bexpress-req-001", "transactionId": "QHK31B9Z1U",
#           "amount": "100", "status": "completed"}
```

The `B2BExpressService.parse_callback` is a static method that takes a `dict` payload and returns a flattened dict.

### TypeScript

```typescript
import { Mpesa, type B2BExpressCallbackPayload } from "daraja-sdk-ts";

const mpesa = new Mpesa({ consumerKey: "…", consumerSecret: "…" });

// Parse using the static method on the service
const parsed = mpesa.b2bExpress.parseCallback(rawPayload as B2BExpressCallbackPayload);
// Returns: { success: boolean, resultCode: string, resultDescription: string,
//            requestId: string, transactionId?: string, amount?: string, status?: string }
```

The `B2BExpressCallbackPayload` interface:

```typescript
interface B2BExpressCallbackPayload {
  resultCode: string;
  resultDesc: string;
  amount: string;
  requestId: string;
  transactionId?: string;
  status?: string;
  paymentReference?: string;
  conversationID?: string;
}
```

The `parseCallback` static method extracts `success`, `resultCode`, `resultDescription`, `requestId`, `transactionId`, `amount`, and `status` into a normalized object.

## Callback authenticity

Verification is an internal SDK policy enabled by default. Configure an explicit
secret, check-value header, and algorithm; middleware verifies the check value
over the raw request bytes and rejects missing or mismatched inputs with `401`
before any handler runs. See [STK callback authenticity](stk-callback.md#callback-authenticity)
for the configuration pattern. The low-level `verify_signature` /
`verifySignature` helpers remain available for explicit checks.
