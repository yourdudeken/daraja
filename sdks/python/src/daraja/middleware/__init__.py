import json
from typing import TYPE_CHECKING, Any

from daraja.exceptions import ValidationError, WebhookVerificationError
from daraja.middleware.django import create_django_health_view, create_django_view
from daraja.middleware.flask import create_flask_blueprint
from daraja.models import classify_c2b_payload
from daraja.webhooks import WebhookManager, WebhookVerificationContext

if TYPE_CHECKING:
    from fastapi import APIRouter

    from daraja import Mpesa

__all__ = [
    "create_fastapi_router",
    "create_flask_blueprint",
    "create_django_view",
    "create_django_health_view",
]


def create_fastapi_router(
    webhook_manager: WebhookManager,
    secret: str | None = None,
    mpesa_client: "Mpesa | None" = None,
    verify_signature: bool | None = None,
    header: str | None = None,
    algorithm: str | None = None,
) -> "APIRouter":
    try:
        from fastapi import APIRouter, HTTPException, Request
        from fastapi.responses import JSONResponse
    except ImportError:
        raise ImportError("fastapi is required. Install with: pip install daraja-sdk-py[fastapi]")

    from daraja import __version__

    # Verification is an internal SDK policy and remains enabled by default.
    # An explicit opt-out is the only way to bypass this boundary.
    verify = True if verify_signature is None else verify_signature

    router = APIRouter()

    if mpesa_client:
        @router.get("/mpesa/health")
        async def health() -> Any:
            import inspect
            import time
            # Await the token probe when the client is async (AsyncMpesa);
            # a sync Mpesa returns a bool directly.
            probe = mpesa_client.check_token()
            token_ok = bool(await probe) if inspect.isawaitable(probe) else bool(probe)
            status = "healthy" if token_ok else "degraded"
            return JSONResponse(
                content={
                    "status": status,
                    "version": __version__,
                    "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "tokenOk": token_ok,
                },
                status_code=200 if token_ok else 503,
            )

    @router.post("/mpesa/webhook")
    async def handle_webhook(request: Request) -> dict[str, Any]:
        raw_body_bytes = await request.body()
        try:
            raw_body = raw_body_bytes.decode("utf-8")
        except UnicodeDecodeError as error:
            raise HTTPException(status_code=400, detail="Invalid JSON body") from error
        try:
            body = json.loads(raw_body) if raw_body else None
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid JSON body")
        if body is None:
            raise HTTPException(status_code=400, detail="Invalid JSON body")

        if verify:
            check_header = header or webhook_manager.check_value_header or ""
            context = WebhookVerificationContext(
                raw_body=raw_body,
                check_value=request.headers.get(check_header, ""),
                secret=secret,
                header=header,
                algorithm=algorithm,
            )
            try:
                webhook_manager.verify_authenticity(context)
            except WebhookVerificationError as error:
                raise HTTPException(
                    status_code=401, detail="Webhook authenticity verification failed"
                ) from error

        if body.get("Body", {}).get("stkCallback"):
            result = webhook_manager.parse_stk_callback(body)
            webhook_manager.dispatch_verified_event("stk:callback", result)
        elif body.get("Result", {}).get("ResultParameters", {}).get("ResultParameter"):
            params = body["Result"]["ResultParameters"]["ResultParameter"]
            has_balance = any(p.get("Key") == "AccountBalance" for p in params)
            has_status = any(p.get("Key") == "TransactionStatus" for p in params)
            keys = {p.get("Key") for p in params}

            if has_balance:
                webhook_manager.dispatch_verified_event("account:balance", body)
            elif has_status:
                webhook_manager.dispatch_verified_event("transaction:status", body)
            elif (
                "B2BRecipientPartyPublicName" in keys
                or "B2BSenderPartyPublicName" in keys
                or "DebitPartyAffectedAccountBalance" in keys
            ):
                webhook_manager.dispatch_verified_event("b2b:result", body)
            elif "OriginalTransactionID" in keys:
                webhook_manager.dispatch_verified_event("reversal:result", body)
            else:
                webhook_manager.dispatch_verified_event("b2c:result", body)
        elif body.get("TransactionType"):
            # Classify by typed shape, not `TransID` presence: validation
            # callbacks also carry a `TransID` (FR-08, AC-12).
            try:
                kind = classify_c2b_payload(body)
            except ValidationError as exc:
                raise HTTPException(
                    status_code=400, detail="Ambiguous C2B callback payload"
                ) from exc
            webhook_manager.dispatch_verified_event(kind, body)
        else:
            raise HTTPException(status_code=400, detail="Unknown webhook event type")

        return {"received": True}

    return router
