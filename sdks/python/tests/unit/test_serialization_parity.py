"""C5.1: one serialization policy and one B2C validation path (AC-17, AC-21).

The carrier payload is intentionally synthetic: it exercises the serializer's
optional-field policy (omit ``None``, keep explicit ``0``/``False``) without
claiming any official Daraja field semantics or making a live call.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest
from pydantic import BaseModel

from daraja import Mpesa
from daraja.client.async_client import AsyncMpesa
from daraja.exceptions import ValidationError
from daraja.models import to_wire_dict

_B2C_BASE = {
    "OriginatorConversationID": "synthetic-originator",
    "CommandID": "BusinessPayment",
    "Amount": 100,
    "PartyA": 600998,
    "PartyB": 254722000000,
    "Remarks": "test",
    "QueueTimeOutURL": "https://example.com/timeout",
    "ResultURL": "https://example.com/result",
}

_B2C_RESPONSE = {
    "OriginatorConversationID": "synthetic-originator",
    "ConversationID": "synthetic-conversation",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
}


class _WireSample(BaseModel):
    required: str
    optional: str | None = None
    zero: int = 0
    flag: bool = False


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
        {
            "consumer_key": "k",
            "consumer_secret": "s",
            "security_credential": "sc",
            "initiator_name": "init",
        }
    )


class TestWireSerializationPolicy:
    def test_omits_absent_optional_and_emits_no_null(self):
        body = to_wire_dict(_WireSample(required="x"))
        assert body == {"required": "x", "zero": 0, "flag": False}
        assert None not in body.values()
        assert "optional" not in body

    def test_preserves_explicit_zero_and_false_and_empty_string(self):
        body = to_wire_dict(
            _WireSample(required="x", optional="", zero=0, flag=False)
        )
        assert body == {"required": "x", "optional": "", "zero": 0, "flag": False}

    def test_sync_b2c_omits_absent_optional_field(self):
        client = _client()
        with patch.object(client, "_post", return_value=_B2C_RESPONSE) as mock_post:
            client.b2c(dict(_B2C_BASE))
            body = mock_post.call_args[0][1]
            assert "Occassion" not in body
            assert None not in body.values()
        client.close()

    @pytest.mark.anyio
    async def test_async_b2c_emits_same_wire_payload_as_sync(self):
        sync_client = _client()
        async_client = _async_client()
        sync_bodies: list[dict] = []
        async_bodies: list[dict] = []

        with patch.object(
            sync_client,
            "_post",
            side_effect=lambda _key, data: (sync_bodies.append(data), _B2C_RESPONSE)[1],
        ):
            sync_client.b2c(dict(_B2C_BASE))

        async def fake_post(_key, data):
            async_bodies.append(data)
            return _B2C_RESPONSE

        async_client._post = fake_post  # type: ignore[method-assign]
        await async_client.b2c(dict(_B2C_BASE))

        assert sync_bodies == async_bodies
        sync_client.close()
        await async_client.close()


class TestSharedB2CValidationPath:
    def test_malformed_amount_matches_direct_and_service(self):
        client = _client()
        malformed = {**_B2C_BASE, "Amount": -5}

        with patch.object(client, "_post") as direct_post:
            with pytest.raises(ValidationError) as direct_error:
                client.b2c(dict(malformed))
            direct_post.assert_not_called()

        with patch.object(client, "_post") as service_post:
            with pytest.raises(ValidationError) as service_error:
                client.b2c_service.send(dict(malformed))
            service_post.assert_not_called()

        assert str(direct_error.value) == str(service_error.value)
        client.close()

    def test_invalid_party_b_matches_direct_and_service(self):
        client = _client()
        malformed = {**_B2C_BASE, "PartyB": 12345}

        with patch.object(client, "_post") as direct_post:
            with pytest.raises(ValidationError) as direct_error:
                client.b2c(dict(malformed))
            direct_post.assert_not_called()

        with patch.object(client, "_post") as service_post:
            with pytest.raises(ValidationError) as service_error:
                client.b2c_service.send(dict(malformed))
            service_post.assert_not_called()

        assert str(direct_error.value) == str(service_error.value)
        client.close()

    @pytest.mark.anyio
    async def test_async_malformed_amount_matches_sync(self):
        sync_client = _client()
        async_client = _async_client()
        malformed = {**_B2C_BASE, "Amount": -5}

        with patch.object(sync_client, "_post") as sync_post:
            with pytest.raises(ValidationError) as sync_error:
                sync_client.b2c(dict(malformed))
            sync_post.assert_not_called()

        calls: list[tuple[str, dict]] = []

        async def fail_if_called(endpoint_key, data):
            calls.append((endpoint_key, data))
            return _B2C_RESPONSE

        async_client._post = fail_if_called  # type: ignore[method-assign]
        with pytest.raises(ValidationError) as async_error:
            await async_client.b2c(dict(malformed))
        assert calls == []

        assert str(sync_error.value) == str(async_error.value)
        sync_client.close()
        await async_client.close()
