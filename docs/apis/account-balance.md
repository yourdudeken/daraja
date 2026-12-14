# Account Balance

> **Status:**  Verified against the sandbox in (Python, TypeScript).

Queries the balance of an M-Pesa paybill or till account. Results are delivered asynchronously via callback.

## Endpoint

`POST /mpesa/accountbalance/v1/query`

## Request fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `Initiator` | string | auto | Username of the initiator. Auto-filled from SDK config if omitted. |
| `SecurityCredential` | string | auto | Encrypted security credential. Auto-generated from `initiatorPassword` if omitted. |
| `CommandID` | `"AccountBalance"` | yes | Fixed value |
| `PartyA` | int | yes | Short code of the organization to query |
| `IdentifierType` | int | no | Identifier type. Default: `4` (organization) |
| `Remarks` | string | yes | Remarks (max 100 characters) |
| `QueueTimeOutURL` | string | yes | HTTPS URL for timeout notifications |
| `ResultURL` | string | yes | HTTPS URL for result callback |

## Response

| Field | Type | Description |
| --- | --- | --- |
| `OriginatorConversationID` | string | Unique ID for the conversation |
| `ConversationID` | string | Unique conversation identifier |
| `ResponseCode` | string | `0` indicates success |
| `ResponseDescription` | string | Human-readable description |

## Usage

```python
from daraja import Mpesa, AccountBalanceRequest

mpesa = Mpesa({
    "consumer_key": "...",
    "consumer_secret": "...",
    "initiator_name": "testapi",
    "initiator_password": "...",
})
response = mpesa.account_balance(AccountBalanceRequest(
    Initiator="testapi",
    SecurityCredential="",
    CommandID="AccountBalance",
    PartyA=174379,
    Remarks="Balance check",
    QueueTimeOutURL="https://example.com/timeout",
    ResultURL="https://example.com/result",
))
```

```typescript
import { Mpesa } from "daraja-sdk-ts";

const mpesa = new Mpesa({
  consumerKey: "...",
  consumerSecret: "...",
  initiatorName: "testapi",
  initiatorPassword: "...",
});
const response = await mpesa.accountBalance.query({
  CommandID: "AccountBalance",
  PartyA: 174379,
  Remarks: "Balance check",
  QueueTimeOutURL: "https://example.com/timeout",
  ResultURL: "https://example.com/result",
});
```

## Notes

- `Initiator` and `SecurityCredential` are auto-filled from the SDK configuration when omitted; request values take precedence. TypeScript fails before HTTP with a field-only `ValidationError` if either value is absent from both the request and resolved config.
- The balance is not returned synchronously — it arrives via the `ResultURL` callback as an `MpesaResult` payload.
- The callback's `ResultParameters` contains an `AccountBalance` field with a pipe-delimited string describing working, utility, charges paid, settlement, and float accounts.
- Parsed balances are exact: `Decimal` in Python and `string` in TypeScript — never `float`/`number` (see [Money & Decimal Precision](../money.md)).
- `IdentifierType` defaults to `4` (organization short code).
- Each account record has **exactly six** pipe-separated fields: name, currency, available, uncleared, reserved, and a sixth value with no official label.
- **Migration note (six-part balance parsing):**
  - **Was:** earlier SDK versions parsed the first five fields, silently dropped the sixth, and could return a partially parsed record from a short string. Earlier guidance also inferred `currentBalance` and `unclearFunds` as names for the parsed amounts.
  - **Now:** the sixth value is exposed as `unmappedValue` on `AccountInfo` (Python `Decimal`, TypeScript exact decimal `string`), and the documented names are `availableBalance`, `unclearedFunds`, and `reservedFunds`. The inferred `currentBalance`/`unclearFunds` names are removed. A record with fewer or more than six fields, or an amount that is not a plain decimal string, is rejected with a typed validation error instead of being parsed partially.
  - **Caller action:** rename any `currentBalance`/`unclearFunds` reads to `availableBalance`/`unclearedFunds`; read the sixth value, if at all, only as opaque `unmappedValue`; handle the validation error for malformed callback records.
  - **Version impact:** a breaking change in 2.0 for account-balance consumers. The provider wire format is unchanged. To roll back, revert the parser and model change together or fix the callback data; never re-map `unmappedValue` to a money field.
- `unmappedValue` is opaque metadata. No financial calculation, balance total, or business decision reads it; use `availableBalance`, `unclearedFunds`, and `reservedFunds` for money logic.
