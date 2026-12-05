from unittest.mock import patch

import pytest

from daraja import Mpesa
from daraja.exceptions import ValidationError
from daraja.models import (
    BillManagerBulkInvoiceRequest,
    BillManagerCancelBulkRequest,
    BillManagerOptInRequest,
    BillManagerSingleInvoiceRequest,
)
from daraja.services import BillManagerService

APP_KEY = "test-bill-manager-app-key"

_OPT_IN = {
    "shortcode": "600986",
    "email": "test@example.com",
    "officialContact": "0712345678",
    "sendReminders": "1",
    "callbackurl": "https://example.com/callback",
}


def _client(app_key: str | None = APP_KEY) -> Mpesa:
    config = {
        "consumer_key": "k",
        "consumer_secret": "s",
        "bill_manager_app_key": app_key,
    }
    return Mpesa(config)


class TestBillManagerClientWiring:
    def test_service_accessor_passes_configured_app_key_header(self):
        client = _client()
        with patch.object(
            client, "_post", return_value={"resmsg": "ok", "rescode": "0"}
        ) as mock_post:
            client.bill_manager_service.opt_in(dict(_OPT_IN))
            _endpoint, _data, headers = (
                mock_post.call_args[0][0],
                mock_post.call_args[0][1],
                mock_post.call_args[1].get("headers"),
            )
            assert headers == {"appKey": APP_KEY}
        client.close()

    def test_direct_method_passes_configured_app_key_header(self):
        client = _client()
        with patch.object(
            client, "_post", return_value={"resmsg": "ok", "rescode": "0"}
        ) as mock_post:
            client.bill_manager(dict(_OPT_IN))
            assert mock_post.call_args[1].get("headers") == {"appKey": APP_KEY}
        client.close()

    def test_missing_configuration_fails_before_post(self):
        client = _client(app_key=None)
        with patch.object(client, "_post") as mock_post:
            with pytest.raises(ValidationError):
                client.bill_manager_service.opt_in(dict(_OPT_IN))
            mock_post.assert_not_called()
            with pytest.raises(ValidationError):
                client.bill_manager(dict(_OPT_IN))
            mock_post.assert_not_called()
        client.close()


class TestBillManagerAppKeyHeader:
    def test_opt_in_sends_app_key_header(self):
        captured = {}

        def fake_post(endpoint_key, data, headers=None):
            captured["endpoint_key"] = endpoint_key
            captured["data"] = data
            captured["headers"] = headers
            return {"app_key": "123456", "resmsg": "Success", "rescode": "0"}

        service = BillManagerService(fake_post, app_key=APP_KEY)
        result = service.opt_in(
            BillManagerOptInRequest(
                shortcode="600986",
                email="test@example.com",
                officialContact="0712345678",
                sendReminders="1",
                callbackurl="https://example.com/callback",
            )
        )

        assert captured["endpoint_key"] == "BILL_MANAGER_OPTIN"
        assert captured["data"]["shortcode"] == "600986"
        assert captured["headers"] == {"appKey": APP_KEY}
        assert result.app_key == "123456"
        assert result.resmsg == "Success"

    def test_every_operation_sends_the_same_header(self):
        calls = []

        def fake_post(endpoint_key, data, headers=None):
            calls.append((endpoint_key, headers))
            return {"resmsg": "ok", "rescode": "0"}

        service = BillManagerService(fake_post, app_key=APP_KEY)
        service.send_single_invoice(
            BillManagerSingleInvoiceRequest(
                externalReference="1107",
                billedFullName="John Doe",
                billedPhoneNumber="0722000000",
                billedPeriod="August 2021",
                invoiceName="Jentrys",
                dueDate="2021-09-15",
                accountReference="A1",
                amount="2000",
            )
        )
        service.send_bulk_invoice(
            BillManagerBulkInvoiceRequest(
                invoices=[
                    BillManagerSingleInvoiceRequest(
                        externalReference="1107",
                        billedFullName="John Doe",
                        billedPhoneNumber="0722000000",
                        billedPeriod="August 2021",
                        invoiceName="Jentrys",
                        dueDate="2021-09-15",
                        accountReference="A1",
                        amount="2000",
                    )
                ]
            )
        )
        service.cancel_bulk_invoices(
            BillManagerCancelBulkRequest(
                externalReferences=[{"externalReference": "113"}]
            )
        )

        assert [endpoint for endpoint, _ in calls] == [
            "BILL_MANAGER_SINGLE_INVOICE",
            "BILL_MANAGER_BULK_INVOICE",
            "BILL_MANAGER_CANCEL_BULK",
        ]
        assert all(headers == {"appKey": APP_KEY} for _, headers in calls)

    def test_missing_app_key_fails_before_network(self):
        called = []

        def fake_post(endpoint_key, data, headers=None):
            called.append(endpoint_key)
            return {}

        service = BillManagerService(fake_post, app_key=None)

        with pytest.raises(ValidationError) as excinfo:
            service.opt_in(
                BillManagerOptInRequest(
                    shortcode="600986",
                    email="test@example.com",
                    officialContact="0712345678",
                    sendReminders="1",
                    callbackurl="https://example.com/callback",
                )
            )

        assert "appKey" in str(excinfo.value)
        assert called == []

    def test_blank_app_key_fails_before_network(self):
        called = []

        def fake_post(endpoint_key, data, headers=None):
            called.append(endpoint_key)
            return {}

        service = BillManagerService(fake_post, app_key="   ")

        with pytest.raises(ValidationError):
            service.cancel_bulk_invoices(
                BillManagerCancelBulkRequest(
                    externalReferences=[{"externalReference": "113"}]
                )
            )

        assert called == []


class TestBillManagerBulkInvoiceWireFormat:
    def test_send_bulk_invoice_posts_raw_array(self):
        captured = {}

        def fake_post(endpoint_key, data, headers=None):
            captured["endpoint_key"] = endpoint_key
            captured["data"] = data
            captured["headers"] = headers
            return {
                "Status_Message": "Success",
                "resmsg": "BILLMGMTSingleInvoiceRequest",
                "rescode": "0",
            }

        service = BillManagerService(fake_post, app_key=APP_KEY)
        service.send_bulk_invoice(
            BillManagerBulkInvoiceRequest(
                invoices=[
                    BillManagerSingleInvoiceRequest(
                        externalReference="1107",
                        billedFullName="John Doe",
                        billedPhoneNumber="0722000000",
                        billedPeriod="August 2021",
                        invoiceName="Jentrys",
                        dueDate="2021-09-15",
                        accountReference="A1",
                        amount="2000",
                    )
                ]
            )
        )

        assert captured["endpoint_key"] == "BILL_MANAGER_BULK_INVOICE"
        assert isinstance(captured["data"], list)
        assert len(captured["data"]) == 1
        assert captured["data"][0]["externalReference"] == "1107"
        assert captured["headers"] == {"appKey": APP_KEY}


class TestBillManagerCancelBulkWireFormat:
    def test_cancel_bulk_invoices_posts_raw_array(self):
        captured = {}

        def fake_post(endpoint_key, data, headers=None):
            captured["endpoint_key"] = endpoint_key
            captured["data"] = data
            captured["headers"] = headers
            return {"Status_Message": "Success", "resmsg": "Deleted", "rescode": "0"}

        service = BillManagerService(fake_post, app_key=APP_KEY)
        service.cancel_bulk_invoices(
            BillManagerCancelBulkRequest(
                externalReferences=[{"externalReference": "113"}, {"externalReference": "114"}]
            )
        )

        assert captured["endpoint_key"] == "BILL_MANAGER_CANCEL_BULK"
        assert isinstance(captured["data"], list)
        assert captured["data"] == [{"externalReference": "113"}, {"externalReference": "114"}]
        assert captured["headers"] == {"appKey": APP_KEY}
