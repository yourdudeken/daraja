# Result Callback (B2C / B2B / Reversal / Transaction Status / Account Balance / Ratiba / Tax Remittance)

Asynchronous API requests (B2C, B2B Buy Goods/Pay Bill, Reversal, Transaction Status, Account Balance, Ratiba, Tax Remittance) deliver their outcomes via a `ResultURL` callback. All use the same `MpesaResult` envelope.

## Payload Structure

```json
{
  "Result": {
    "ResultType": 0,
    "ResultCode": 0,
    "ResultDesc": "The service request is processed successfully.",
    "OriginatorConversationID": "22971-34832861-1",
    "ConversationID": "AG_20231019_00000000000000000000000001",
    "TransactionID": "QHK31B9Z1U",
    "ResultParameters": {
      "ResultParameter": [
        { "Key": "TransactionAmount", "Value": "100" },
        { "Key": "TransactionReceipt", "Value": "QHK31B9Z1U" },
        { "Key": "B2CRecipientPartyPublicName", "Value": "John Doe 254712345678" },
        { "Key": "B2CWorkingAccountAvailableFunds", "Value": "4567.00" },
        { "Key": "B2CUtilityAccountAvailableFunds", "Value": "0.00" },
        { "Key": "B2CTimeStamp", "Value": "20231019150028" },
        { "Key": "B2CConversationParametersConversationID", "Value": "AG_20231019_00000000000000000000000001" },
        { "Key": "B2CResultStatus", "Value": "Completed" }
      ]
    },
    "ReferenceData": {
      "ReferenceItem": {
        "Key": "QueueTimeoutURL",
        "Value": "https://yourapp.com/callbacks/timeout"
      }
    }
  }
}
```

**Top-level fields:**

| Field | Type | Description |
|---|---|---|
| `ResultType` | int | `0` = default |
| `ResultCode` | int | `0` = success; non-zero = failure |
| `ResultDesc` | string | Human-readable result description |
| `OriginatorConversationID` | string | ID from the original API request |
| `ConversationID` | string | Safaricom conversation ID |
| `TransactionID` | string | M-Pesa transaction ID |
| `ResultParameters.ResultParameter` | array | Key/value pairs specific to the API call |
| `ReferenceData.ReferenceItem` | object | Additional reference data |

**Common `ResultParameter` keys vary by API type:**

| API | Notable Keys |
|---|---|
| B2C | `TransactionReceipt`, `B2CRecipientPartyPublicName`, `B2CWorkingAccountAvailableFunds`, `B2CTimeStamp`, `B2CResultStatus` |
| B2B | `B2BRecipientPartyPublicName`, `B2BSenderPartyPublicName`, `TransactionReceipt` |
| Reversal | `OriginalTransactionID`, `ConversationID` |
| Transaction Status | `TransactionStatus` |
| Account Balance | `AccountBalance` (multiple account entries) |

## How the SDKs Route Result Callbacks

TypeScript and Python emit result callbacks as typed events; the handler receives the full `MpesaResult` object.

## SDK Examples

### Python

```python
from daraja import Mpesa, MpesaResult
from daraja.webhooks import WebhookManager

mpesa = Mpesa({"consumer_key": "…", "consumer_secret": "…"})

manager = WebhookManager()

# Register handlers for specific event types
manager.on("b2c:result", lambda event, payload: handle_b2c(payload))
manager.on("b2b:result", lambda event, payload: handle_b2b(payload))
manager.on("reversal:result", lambda event, payload: handle_reversal(payload))
manager.on("account:balance", lambda event, payload: handle_balance(payload))
manager.on("transaction:status", lambda event, payload: handle_status(payload))

# Emit manually if needed
manager.emit("b2c:result", parsed_result)

# Parse result callbacks via the typed model
from daraja.models import MpesaResult

result = MpesaResult(**raw_body)
result.Result.TransactionID
result.Result.ResultCode
result.Result.ResultParameters.ResultParameter  # list of {Key, Value} dicts
```

The handler signature is `Callable[[str, Any], None]` — the first argument is the event type string, the second is the payload.

### TypeScript

```typescript
import { Mpesa, type MpesaResult } from "daraja-sdk-ts";

const mpesa = new Mpesa({ consumerKey: "…", consumerSecret: "…" });

// Register handlers
mpesa.webhooks.on("b2c:result", (event) => {
  const result = event.payload as MpesaResult;
  console.log(result.Result.TransactionID, result.Result.ResultCode);
});

mpesa.webhooks.on("b2b:result", (event) => { /* … */ });
mpesa.webhooks.on("reversal:result", (event) => { /* … */ });
mpesa.webhooks.on("transaction:status", (event) => { /* … */ });
mpesa.webhooks.on("account:balance", (event) => { /* … */ });

// Use the static parsers for convenience
const b2cParsed = mpesa.webhooks.parseB2CCallback(b2cPayload);
// Returns: { success: boolean, transactionId: string, resultCode: number,
//            resultDescription: string, details?: Record<string, string | number> }

const b2bParsed = mpesa.webhooks.parseB2BCallback(b2bPayload);
const reversalParsed = mpesa.webhooks.parseReversalCallback(reversalPayload);
const statusParsed = mpesa.webhooks.parseTransactionStatusCallback(statusPayload);
const balanceParsed = mpesa.webhooks.parseAccountBalanceCallback(balancePayload);
// All return a normalized result from MpesaResult
```

Monetary values returned by these parsers (`amount`, and the `AccountInfo`
balances) are exact decimal strings, never numbers — see
[Money & Decimal Precision](../money.md).

The `MpesaResult` interface:

```typescript
interface MpesaResult {
  Result: {
    ResultType: number;
    ResultCode: number;
    ResultDesc: string;
    OriginatorConversationID: string;
    ConversationID: string;
    TransactionID: string;
    ResultParameters?: {
      ResultParameter: Array<{ Key: string; Value: string | number }>;
    };
    ReferenceData?: {
      ReferenceItem: { Key: string; Value: string };
    };
  };
}
```
## Callback authenticity

Verification is an internal SDK policy enabled by default. Configure an explicit
secret, check-value header, and algorithm; middleware verifies the check value
over the raw request bytes and rejects missing or mismatched inputs with `401`
before any handler runs. See [STK callback authenticity](stk-callback.md#callback-authenticity)
for the configuration pattern. The low-level `verify_signature` /
`verifySignature` helpers remain available for explicit checks.
