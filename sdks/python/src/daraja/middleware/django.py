from typing import TYPE_CHECKING, Any

from daraja import __version__
from daraja.exceptions import ValidationError, WebhookVerificationError
from daraja.models import classify_c2b_payload
from daraja.webhooks import WebhookManager, WebhookVerificationContext

if TYPE_CHECKING:
    from daraja import Mpesa


def create_django_view(
    webhook_manager: WebhookManager,
    secret: str | None = None,
    verify_signature: bool | None = None,
    header: str | None = None,
    algorithm: str | None = None,
) -> Any:
    try:
        from django.http import HttpResponse, HttpResponseBadRequest, JsonResponse
        from django.views.decorators.csrf import csrf_exempt
        from django.views.decorators.http import require_POST
    except ImportError:
        raise ImportError("django is required. Install with: pip install daraja-sdk-py[django]")

    # Verification is an internal SDK policy and remains enabled by default.
    # An explicit opt-out is the only way to bypass this boundary.
    verify = True if verify_signature is None else verify_signature

    @csrf_exempt  # type: ignore[untyped-decorator]
    @require_POST  # type: ignore[untyped-decorator]
    def handle_webhook(request: Any) -> Any:
        import json

        try:
            raw_body = request.body.decode("utf-8")
            body = json.loads(raw_body)
        except (ValueError, AttributeError, UnicodeDecodeError):
            return HttpResponseBadRequest("Invalid JSON body")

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
            except WebhookVerificationError:
                return HttpResponse("Webhook authenticity verification failed", status=401)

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
            except ValidationError:
                return HttpResponseBadRequest("Ambiguous C2B callback payload")
            webhook_manager.dispatch_verified_event(kind, body)
        else:
            return HttpResponseBadRequest("Unknown webhook event type")

        return JsonResponse({"received": True})

    return handle_webhook


def create_django_health_view(mpesa_client: "Mpesa") -> Any:
    try:
        from django.http import JsonResponse
    except ImportError:
        raise ImportError("django is required. Install with: pip install daraja-sdk-py[django]")

    import sys
    import time

    start = time.time()

    def health(request: Any) -> Any:
        import inspect
        probe = mpesa_client.check_token()
        if inspect.isawaitable(probe):
            # An AsyncMpesa cannot be probed from a sync Django view.
            probe.close()
            token_ok = False
        else:
            token_ok = bool(probe)
        status = "healthy" if token_ok else "degraded"
        return JsonResponse({
            "status": status,
            "version": __version__,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "tokenOk": token_ok,
            "uptime": f"{int(time.time() - start)}s",
            "python_version": sys.version,
        }, status=200 if token_ok else 503)

    return health
