import inspect
from collections.abc import Awaitable, Callable
from typing import Any

from daraja import Mpesa, __version__


def build_health_payload(
    token_valid: bool,
    environment: str,
    error: dict[str, Any] | str | None = None,
) -> dict[str, Any]:
    """Build the canonical camelCase health payload shared by every surface.

    See ``specs/05-data-model.md`` section 5.9. Legacy snake_case keys are never
    emitted; migration notes map the old names to ``tokenOk`` and ``runtime``.
    """
    import time

    payload: dict[str, Any] = {
        "status": "healthy" if token_valid else "degraded",
        "tokenOk": token_valid,
        "environment": environment,
        "runtime": {"name": "python", "version": __version__},
        "checkedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    if error is not None:
        payload["error"] = error
    return payload


def create_health_endpoint(mpesa_client: Mpesa) -> Callable[[], dict[str, Any]]:
    """Synchronous health probe for :class:`daraja.Mpesa`.

    Uses the client's public ``check_token()`` accessor (never touches
    ``_token_manager``) and reports ``tokenOk=False`` when the token endpoint
    is unreachable.
    """

    def health() -> dict[str, Any]:
        probe = mpesa_client.check_token()
        if inspect.isawaitable(probe):
            # An AsyncMpesa cannot be probed from a sync endpoint; close the
            # coroutine (which also suppresses an un-awaited warning) and fail
            # fast instead of reporting a bogus "healthy".
            closer = getattr(probe, "close", None)
            if callable(closer):
                closer()
            raise TypeError(
                "create_health_endpoint requires a sync Mpesa; use "
                "create_async_health_endpoint for AsyncMpesa."
            )
        return build_health_payload(bool(probe), mpesa_client.environment)

    return health


def create_async_health_endpoint(
    mpesa_client: Any,
) -> Callable[[], Awaitable[dict[str, Any]]]:
    """Async health probe for :class:`daraja.AsyncMpesa`.

    Awaits the client's ``check_token()`` coroutine instead of leaving it
    un-awaited, so an unreachable token endpoint is reported as degraded.
    """

    async def health() -> dict[str, Any]:
        token_valid = await mpesa_client.check_token()
        return build_health_payload(bool(token_valid), mpesa_client.environment)

    return health
