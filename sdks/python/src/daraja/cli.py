"""Command-line interface for the M-Pesa Daraja API.

Mirrors the TypeScript SDK's `mpesa` CLI commands.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from typing import Any

from daraja import Mpesa
from daraja._version import __version__
from daraja.models import (
    AccountBalanceRequest,
    MpesaConfig,
    STKPushRequest,
    STKQueryRequest,
    TransactionStatusRequest,
)
from daraja.utils.redaction import scrub_output, scrub_secrets

VERSION = __version__

# Safe secret input channels (FR-22, AC-27). A secret may be supplied (in
# precedence order) as the existing argv flag, in a JSON secrets document
# (``--secrets-file`` / ``--secrets-stdin``), or through an environment
# variable. Argv secrets remain supported for backwards compatibility but are
# never required.
SECRET_ENV_NAMES = {
    "consumer_key": "DARAJA_CONSUMER_KEY",
    "consumer_secret": "DARAJA_CONSUMER_SECRET",
    "passkey": "DARAJA_PASSKEY",
    "credential": "DARAJA_SECURITY_CREDENTIAL",
    "password": "DARAJA_STK_PASSWORD",
    "initiator_password": "DARAJA_INITIATOR_PASSWORD",
}

# Accept both snake_case (Python) and camelCase (TypeScript) document keys so
# one secrets document works for both SDK CLIs.
_SECRET_DOCUMENT_KEYS = {
    "consumer_key": ("consumer_key", "consumerKey"),
    "consumer_secret": ("consumer_secret", "consumerSecret"),
    "passkey": ("passkey",),
    "credential": ("security_credential", "securityCredential", "credential"),
    "password": ("stk_password", "stkPassword", "password"),
    "initiator_password": ("initiator_password", "initiatorPassword"),
}

_stdin_consumed = False


def _read_secrets_document(secrets_file: str | None, secrets_stdin: bool) -> dict[str, Any]:
    global _stdin_consumed
    if secrets_file and secrets_stdin:
        raise ValueError("use either --secrets-file or --secrets-stdin, not both")
    if secrets_stdin:
        if _stdin_consumed:
            raise ValueError("--secrets-stdin can only be read once per invocation")
        _stdin_consumed = True
        raw = sys.stdin.read()
    elif secrets_file:
        try:
            with open(secrets_file, encoding="utf-8") as handle:
                raw = handle.read()
        except OSError:
            # Static message: do not echo the path or the underlying error.
            raise ValueError("unable to read --secrets-file") from None
    else:
        return {}

    try:
        document = json.loads(raw)
    except ValueError:
        raise ValueError("secrets document is not valid JSON") from None
    if not isinstance(document, dict):
        raise ValueError("secrets document must be a JSON object")
    return document


def resolve_cli_secrets(
    *,
    consumer_key: str | None = None,
    consumer_secret: str | None = None,
    passkey: str | None = None,
    credential: str | None = None,
    password: str | None = None,
    initiator_password: str | None = None,
    secrets_file: str | None = None,
    secrets_stdin: bool = False,
) -> dict[str, str]:
    """Resolve secrets from argv, then a secrets document, then the environment."""
    argv = {
        "consumer_key": consumer_key,
        "consumer_secret": consumer_secret,
        "passkey": passkey,
        "credential": credential,
        "password": password,
        "initiator_password": initiator_password,
    }
    document = _read_secrets_document(secrets_file, secrets_stdin)
    resolved: dict[str, str] = {}
    for key, env_name in SECRET_ENV_NAMES.items():
        value = argv[key]
        if value is None:
            for alias in _SECRET_DOCUMENT_KEYS[key]:
                if alias in document:
                    candidate = document[alias]
                    if not isinstance(candidate, str):
                        raise ValueError(f"secrets document field '{alias}' must be a string")
                    value = candidate
                    break
        if value is None:
            value = os.environ.get(env_name)
        if value is not None:
            resolved[key] = value
    return resolved


def require_secret(value: str | None, label: str, key: str, flag: str) -> str:
    """Return ``value`` or raise a channel-guidance error that never echoes it."""
    if not value:
        env_name = SECRET_ENV_NAMES[key]
        raise ValueError(
            f"{label} is required; use {flag}, --secrets-file, --secrets-stdin, or {env_name}"
        )
    return value


def _auth(args: argparse.Namespace) -> dict[str, str]:
    resolved = resolve_cli_secrets(
        consumer_key=getattr(args, "consumer_key", None),
        consumer_secret=getattr(args, "consumer_secret", None),
        passkey=getattr(args, "passkey", None),
        credential=getattr(args, "credential", None),
        password=getattr(args, "password", None),
        initiator_password=getattr(args, "initiator_password", None),
        secrets_file=getattr(args, "secrets_file", None),
        secrets_stdin=getattr(args, "secrets_stdin", False),
    )
    resolved["consumer_key"] = require_secret(
        resolved.get("consumer_key"), "Consumer key", "consumer_key", "--consumer-key"
    )
    resolved["consumer_secret"] = require_secret(
        resolved.get("consumer_secret"), "Consumer secret", "consumer_secret", "--consumer-secret"
    )
    return resolved


def _client(args: argparse.Namespace, secrets: dict[str, str]) -> Mpesa:
    config = MpesaConfig(
        consumer_key=secrets["consumer_key"],
        consumer_secret=secrets["consumer_secret"],
        environment=args.env,
        passkey=secrets.get("passkey"),
        initiator_name=getattr(args, "initiator", None),
        initiator_password=secrets.get("initiator_password"),
        security_credential=secrets.get("credential"),
    )
    return Mpesa(config)


def _require(*values: Any) -> None:
    if any(v is None or v == "" for v in values):
        raise ValueError("missing required option(s)")


def _print(data: Any) -> None:
    print(json.dumps(scrub_output(data), indent=2, default=str))


def cmd_token(args: argparse.Namespace) -> None:
    secrets = _auth(args)
    with _client(args, secrets) as mpesa:
        token = mpesa.get_access_token()
    # Bearer tokens are printed only when the operator explicitly opts in.
    if getattr(args, "show_token", False):
        print(json.dumps({"access_token": token, "environment": args.env}, indent=2))
    else:
        _print({"environment": args.env, "token_received": True})


def cmd_health(args: argparse.Namespace) -> None:
    secrets = _auth(args)
    start = time.time()
    try:
        with _client(args, secrets) as mpesa:
            mpesa.get_access_token()
        result: dict[str, Any] = {
            "status": "healthy",
            "environment": args.env,
            "latency_ms": int((time.time() - start) * 1000),
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
    except Exception as e:  # pragma: no cover - error path
        result = {
            "status": "unhealthy",
            "environment": args.env,
            "error": scrub_secrets(str(e)),
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        sys.exit(1)
    _print(result)


def cmd_stk_push(args: argparse.Namespace) -> None:
    secrets = _auth(args)
    require_secret(secrets.get("passkey"), "Passkey", "passkey", "--passkey")
    _require(args.shortcode, args.phone, args.amount)
    request = STKPushRequest(
        BusinessShortCode=args.shortcode,
        TransactionType="CustomerPayBillOnline",
        Amount=args.amount,
        PartyA=int(args.phone),
        PartyB=int(args.shortcode),
        PhoneNumber=int(args.phone),
        CallBackURL=args.callback,
        AccountReference=args.reference,
        TransactionDesc=args.description,
    )
    with _client(args, secrets) as mpesa:
        result = mpesa.stk_push(request)
    _print(result.model_dump())


def cmd_stk_query(args: argparse.Namespace) -> None:
    secrets = _auth(args)
    require_secret(secrets.get("passkey"), "Passkey", "passkey", "--passkey")
    _require(args.shortcode, args.checkout_id)
    request = STKQueryRequest(
        BusinessShortCode=str(args.shortcode),
        CheckoutRequestID=args.checkout_id,
    )
    with _client(args, secrets) as mpesa:
        result = mpesa.stk_query(request)
    _print(result.model_dump())


def cmd_transaction_status(args: argparse.Namespace) -> None:
    secrets = _auth(args)
    credential = require_secret(
        secrets.get("credential"), "Security credential", "credential", "--credential"
    )
    _require(args.shortcode, args.transaction_id, args.initiator)
    request = TransactionStatusRequest(
        Initiator=args.initiator,
        SecurityCredential=credential,
        CommandID="TransactionStatusQuery",
        TransactionID=args.transaction_id,
        PartyA=int(args.shortcode),
        IdentifierType=args.identifier_type,
        Remarks="CLI query",
        QueueTimeOutURL=args.timeout,
        ResultURL=args.result,
    )
    with _client(args, secrets) as mpesa:
        result = mpesa.transaction_status(request)
    _print(result.model_dump())


def cmd_account_balance(args: argparse.Namespace) -> None:
    secrets = _auth(args)
    credential = require_secret(
        secrets.get("credential"), "Security credential", "credential", "--credential"
    )
    _require(args.shortcode, args.initiator)
    request = AccountBalanceRequest(
        Initiator=args.initiator,
        SecurityCredential=credential,
        CommandID="AccountBalance",
        PartyA=int(args.shortcode),
        IdentifierType=args.identifier_type,
        Remarks="CLI balance query",
        QueueTimeOutURL=args.timeout,
        ResultURL=args.result,
    )
    with _client(args, secrets) as mpesa:
        result = mpesa.account_balance(request)
    _print(result.model_dump())


def _add_auth_options(p: argparse.ArgumentParser) -> None:
    """Register the common credential channels; none of them are required argv."""
    p.add_argument("--consumer-key", help="Consumer key (or DARAJA_CONSUMER_KEY)")
    p.add_argument("--consumer-secret", help="Consumer secret (or DARAJA_CONSUMER_SECRET)")
    p.add_argument("--secrets-file", help="JSON file with consumerKey/consumerSecret")
    p.add_argument("--secrets-stdin", action="store_true", help="Read JSON secrets from stdin")
    p.add_argument("--env", default="sandbox", help="sandbox or production")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="mpesa", description="M-Pesa Daraja API CLI")
    parser.add_argument("--version", action="version", version=VERSION)
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("token", help="Generate OAuth access token")
    _add_auth_options(p)
    p.add_argument("--show-token", action="store_true", help="Print the bearer token")
    p.set_defaults(func=cmd_token)

    p = sub.add_parser("health", help="Check API health by acquiring a test token")
    _add_auth_options(p)
    p.set_defaults(func=cmd_health)

    p = sub.add_parser("stk-push", help="Send STK Push payment request")
    _add_auth_options(p)
    p.add_argument("--shortcode", type=int, required=True)
    p.add_argument("--passkey", help="Lipa na M-Pesa passkey (or DARAJA_PASSKEY)")
    p.add_argument("--phone", type=int, required=True)
    p.add_argument("--amount", type=int, required=True)
    p.add_argument("--callback", default="https://example.com/callback")
    p.add_argument("--reference", default="cli-test")
    p.add_argument("--description", default="CLI payment")
    p.set_defaults(func=cmd_stk_push)

    p = sub.add_parser("stk-query", help="Query STK Push status")
    _add_auth_options(p)
    p.add_argument("--shortcode", type=int, required=True)
    p.add_argument("--passkey", help="Lipa na M-Pesa passkey (or DARAJA_PASSKEY)")
    p.add_argument("--checkout-id", required=True)
    p.set_defaults(func=cmd_stk_query)

    p = sub.add_parser("transaction-status", help="Query transaction status")
    _add_auth_options(p)
    p.add_argument("--shortcode", type=int, required=True)
    p.add_argument("--transaction-id", required=True)
    p.add_argument("--initiator", required=True)
    p.add_argument("--credential", help="Encrypted security credential")
    p.add_argument("--identifier-type", type=int, default=4)
    p.add_argument("--timeout", default="https://example.com/timeout")
    p.add_argument("--result", default="https://example.com/result")
    p.set_defaults(func=cmd_transaction_status)

    p = sub.add_parser("account-balance", help="Query account balance")
    _add_auth_options(p)
    p.add_argument("--shortcode", type=int, required=True)
    p.add_argument("--initiator", required=True)
    p.add_argument("--credential", help="Encrypted security credential")
    p.add_argument("--identifier-type", type=int, default=4)
    p.add_argument("--timeout", default="https://example.com/timeout")
    p.add_argument("--result", default="https://example.com/result")
    p.set_defaults(func=cmd_account_balance)

    return parser


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        args.func(args)
    except SystemExit:
        raise
    except Exception as e:  # pragma: no cover - error path
        print(f"Error: {scrub_secrets(str(e))}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
