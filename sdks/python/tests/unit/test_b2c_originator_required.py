"""Regression: B2C requires and serializes a merchant-generated originator.

``OriginatorConversationID`` must be supplied by the caller, must fail before
any HTTP attempt when missing or blank, and must never be dropped by the
serializer. ``QueueTimeOutURL`` remains the canonical request field.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest
from pydantic import ValidationError as PydanticValidationError

from daraja import Mpesa

_RESPONSE = {
    "OriginatorConversationID": "oci-1",
    "ConversationID": "ci-1",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
}

_B2C_BASE = {
    "CommandID": "BusinessPayment",
    "Amount": 100,
    "PartyA": 600998,
    "PartyB": 254722000000,
    "Remarks": "test",
    "QueueTimeOutURL": "https://example.com/timeout",
    "ResultURL": "https://example.com/result",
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


def test_b2c_rejects_missing_originator_before_http() -> None:
    client = _client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError):
            client.b2c(dict(_B2C_BASE))
        mock_post.assert_not_called()
    client.close()


@pytest.mark.parametrize("originator", ["", "   "])
def test_b2c_rejects_blank_originator_before_http(originator: str) -> None:
    client = _client()
    with patch.object(client, "_post") as mock_post:
        with pytest.raises(PydanticValidationError):
            client.b2c({**_B2C_BASE, "OriginatorConversationID": originator})
        mock_post.assert_not_called()
    client.close()


def test_b2c_serializes_originator_and_canonical_timeout_field() -> None:
    client = _client()
    with patch.object(client, "_post", return_value=_RESPONSE) as mock_post:
        client.b2c({
            **_B2C_BASE,
            "OriginatorConversationID": " merchant-generated-id ",
            "QueueTimeOutURL": " https://example.com/timeout ",
        })
        body = mock_post.call_args[0][1]
        assert body["OriginatorConversationID"] == " merchant-generated-id "
        assert list(body.values()).count(" merchant-generated-id ") == 1
        assert body["QueueTimeOutURL"] == " https://example.com/timeout "
        assert "QueueTimeoutURL" not in body
    client.close()
