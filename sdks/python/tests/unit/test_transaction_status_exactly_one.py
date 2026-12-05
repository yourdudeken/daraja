"""Offline fail-closed regressions for Transaction Status identifiers (FR-12, AC-16).

A Transaction Status request must carry exactly one of ``TransactionID`` or
``OriginalConversationID``. Neither, both, or blank-only identifiers must fail
before any HTTP attempt, and only the chosen identifier may reach the wire.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest
from pydantic import ValidationError as PydanticValidationError

from daraja import Mpesa
from daraja.client.async_client import AsyncMpesa
from daraja.models import MpesaConfig, TransactionStatusRequest
from daraja.services import TransactionStatusService

_RESPONSE = {
    "OriginatorConversationID": "oci-synthetic",
    "ConversationID": "ci-synthetic",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
}

_BASE = {
    "CommandID": "TransactionStatusQuery",
    "PartyA": 600000,
    "ResultURL": "https://example.invalid/result",
    "QueueTimeOutURL": "https://example.invalid/timeout",
    "Remarks": "status check",
}


def _client() -> Mpesa:
    return Mpesa(
        {
            "consumer_key": "k",
            "consumer_secret": "s",
            "security_credential": "sc",
            "initiator_name": "init",
        }
    )


def _async_client() -> AsyncMpesa:
    return AsyncMpesa(
        MpesaConfig(
            consumer_key="k",
            consumer_secret="s",
            security_credential="sc",
            initiator_name="init",
        )
    )


def _ok_post(*_args: object) -> dict[str, str]:
    return _RESPONSE


def _request_with(**identifiers: str) -> TransactionStatusRequest:
    return TransactionStatusRequest(
        Initiator="init", SecurityCredential="sc", **_BASE, **identifiers
    )


def _mutated_request() -> TransactionStatusRequest:
    request = _request_with(TransactionID="T1")
    request.OriginalConversationID = "OC1"
    return request


@pytest.mark.parametrize(
    ("identifiers", "message"),
    [
        ({}, "Either TransactionID or OriginalConversationID is required"),
        ({"TransactionID": ""}, "Either TransactionID or OriginalConversationID is required"),
        (
            {"OriginalConversationID": "   "},
            "Either TransactionID or OriginalConversationID is required",
        ),
        (
            {"TransactionID": "T1", "OriginalConversationID": "OC1"},
            "exactly one of TransactionID or OriginalConversationID, not both",
        ),
    ],
)
def test_model_rejects_neither_or_both(identifiers: dict[str, str], message: str) -> None:
    with pytest.raises(PydanticValidationError, match=message):
        TransactionStatusRequest(
            Initiator="init",
            SecurityCredential="sc",
            **_BASE,
            **identifiers,
        )


@pytest.mark.parametrize(
    "identifiers",
    [
        {},
        {"TransactionID": "T1", "OriginalConversationID": "OC1"},
        {"TransactionID": "", "OriginalConversationID": "   "},
    ],
)
def test_sync_client_fails_before_http(identifiers: dict[str, str]) -> None:
    client = _client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError):
            client.transaction_status({**_BASE, **identifiers})
        mock_post.assert_not_called()
    client.close()


@pytest.mark.anyio
@pytest.mark.parametrize(
    "identifiers",
    [
        {},
        {"TransactionID": "T1", "OriginalConversationID": "OC1"},
        {"TransactionID": "", "OriginalConversationID": "   "},
    ],
)
async def test_async_client_fails_before_http(identifiers: dict[str, str]) -> None:
    client = _async_client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError):
            await client.transaction_status({**_BASE, **identifiers})
        mock_post.assert_not_called()
    await client.close()


@pytest.mark.parametrize(
    "identifiers",
    [
        {},
        {"TransactionID": "T1", "OriginalConversationID": "OC1"},
    ],
)
def test_service_fails_before_http(identifiers: dict[str, str]) -> None:
    service = TransactionStatusService(_ok_post)
    with pytest.raises(PydanticValidationError):
        service.query(
            {"Initiator": "init", "SecurityCredential": "sc", **_BASE, **identifiers}
        )


@pytest.mark.parametrize(
    ("identifiers", "expected_key", "expected_value", "absent_key"),
    [
        ({"TransactionID": "T1"}, "TransactionID", "T1", "OriginalConversationID"),
        ({"OriginalConversationID": "OC1"}, "OriginalConversationID", "OC1", "TransactionID"),
        (
            {"TransactionID": "   ", "OriginalConversationID": "OC1"},
            "OriginalConversationID",
            "OC1",
            "TransactionID",
        ),
    ],
)
def test_exactly_one_identifier_is_serialized(
    identifiers: dict[str, str],
    expected_key: str,
    expected_value: str,
    absent_key: str,
) -> None:
    client = _client()
    with patch.object(client, "_post", return_value=_RESPONSE) as mock_post:
        client.transaction_status({**_BASE, **identifiers})
        body = mock_post.call_args[0][1]
        assert body[expected_key] == expected_value
        assert absent_key not in body
    client.close()


def test_boundary_rejects_post_construction_assignment() -> None:
    client = _client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError, match="not both"):
            client.transaction_status(_mutated_request())
        mock_post.assert_not_called()
    client.close()


@pytest.mark.anyio
async def test_async_boundary_rejects_post_construction_assignment() -> None:
    client = _async_client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError, match="not both"):
            await client.transaction_status(_mutated_request())
        mock_post.assert_not_called()
    await client.close()


def test_service_rejects_post_construction_assignment() -> None:
    service = TransactionStatusService(_ok_post)
    with pytest.raises(PydanticValidationError, match="not both"):
        service.query(_mutated_request())


def test_boundary_rejects_model_copy_with_both_identifiers() -> None:
    request = _request_with(TransactionID="T1").model_copy(
        update={"OriginalConversationID": "OC1"}
    )
    client = _client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError, match="not both"):
            client.transaction_status(request)
        mock_post.assert_not_called()
    client.close()


@pytest.mark.parametrize(
    "identifiers",
    [{"TransactionID": "   "}, {"TransactionID": "T1", "OriginalConversationID": "OC1"}],
)
def test_boundary_rejects_model_construct_bypass(identifiers: dict[str, str]) -> None:
    request = TransactionStatusRequest.model_construct(
        Initiator="init", SecurityCredential="sc", **_BASE, **identifiers
    )
    client = _client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError):
            client.transaction_status(request)
        mock_post.assert_not_called()
    client.close()


def test_valid_model_instance_serializes_only_its_identifier() -> None:
    client = _client()
    with patch.object(client, "_post", return_value=_RESPONSE) as mock_post:
        client.transaction_status(_request_with(OriginalConversationID="OC1"))
        body = mock_post.call_args[0][1]
        assert body["OriginalConversationID"] == "OC1"
        assert "TransactionID" not in body
    client.close()


def test_validation_error_message_does_not_echo_security_credential() -> None:
    with pytest.raises(PydanticValidationError) as exc_info:
        TransactionStatusRequest(
            Initiator="init", SecurityCredential="SENSITIVE_SC", **_BASE
        )
    # Structured errors()[i]["input"] for validator-raised errors still
    # contains the input dict in Pydantic 2.x; FR-18/C6.3 owns that wrapper.
    assert "SENSITIVE_SC" not in str(exc_info.value)
