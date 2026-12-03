from typing import TYPE_CHECKING, Any

from daraja import __version__
from daraja.exceptions import ValidationError, WebhookVerificationError
from daraja.models import classify_c2b_payload
from daraja.webhooks import WebhookManager, WebhookVerificationContext

if TYPE_CHECKING:
    from daraja import Mpesa


def create_flask_blueprint(
    webhook_manager: WebhookManager,
    secret: str | None = None,
    mpesa_client: "Mpesa | None" = None,
    verify_signature: bool | None = None,
    header: str | None = None,
    algorithm: str | None = None,
) -> Any:
    try:
        from flask import Blueprint, abort, jsonify, request
    except ImportError:
        raise ImportError("flask is required. Install with: pip install daraja-sdk-py[flask]")

    # Verification is an internal SDK policy and remains enabled by default.
    # An explicit opt-out is the only way to bypass this boundary.
    verify = True if verify_signature is None else verify_signature

    bp = Blueprint("mpesa", __name__, url_prefix="/mpesa")

    if mpesa_client:
        @bp.route("/health", methods=["GET"])
        def health() -> Any:
            import inspect
            import time
            probe = mpesa_client.check_token()
            if inspect.isawaitable(probe):
                # An AsyncMpesa cannot be probed from a sync Flask view.
                probe.close()
                token_ok = False
            else:
                token_ok = bool(probe)
            status = "healthy" if token_ok else "degraded"
            resp = {
                "status": status,
                "version": __version__,
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "tokenOk": token_ok,
            }
            return jsonify(resp), 200 if token_ok else 503

    @bp.route("/webhook", methods=["POST"])
    def handle_webhook() -> Any:
        try:
            raw_body = request.get_data().decode("utf-8")
        except UnicodeDecodeError:
            abort(400, description="Invalid JSON body")
        body = request.get_json(silent=True)
        if body is None:
            abort(400, description="Invalid JSON body")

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
                abort(401, description="Webhook authenticity verification failed")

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
                abort(400, description="Ambiguous C2B callback payload")
            webhook_manager.dispatch_verified_event(kind, body)
        else:
            abort(400, description="Unknown webhook event type")

        return jsonify({"received": True})

    return bp
