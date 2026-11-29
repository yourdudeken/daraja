"""Regression: B2Pochi still omits its own optional originator field.

B2C requires a merchant-generated ``OriginatorConversationID``; B2Pochi is a
separate operation and keeps its current optional-field behavior. This test
pins that separation so the B2C change does not leak into B2Pochi.
"""

from __future__ import annotations

from unittest.mock import patch

from daraja import Mpesa

_RESPONSE = {
    "OriginatorConversationID": "oci-1",
    "ConversationID": "ci-1",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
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


def test_b2pochi_omits_originator_conversation_id_when_absent() -> None:
    client = _client()
    with patch.object(client, "_post", return_value=_RESPONSE) as mock_post:
        client.b2pochi(
            {
                "CommandID": "BusinessPayToPochi",
                "Amount": 100,
                "PartyA": 600998,
                "PartyB": 254722000000,
                "Remarks": "test",
                "QueueTimeOutURL": "https://example.com/timeout",
                "ResultURL": "https://example.com/result",
            }
        )
        body = mock_post.call_args[0][1]
        assert "OriginatorConversationID" not in body
    client.close()
