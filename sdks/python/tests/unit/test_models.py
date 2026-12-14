import pytest
from pydantic import ValidationError

from daraja.models import IMSIV2Response, STKCallbackPayload


class TestSTKCallbackPayload:
    def test_parse_success(self):
        payload = STKCallbackPayload.model_validate({
            "Body": {
                "stkCallback": {
                    "MerchantRequestID": "mri-1",
                    "CheckoutRequestID": "cri-1",
                    "ResultCode": 0,
                    "ResultDesc": "Success",
                    "CallbackMetadata": {
                        "Item": [{"Name": "Amount", "Value": 100}],
                    },
                },
            },
        })
        assert payload.Body.stkCallback.ResultCode == 0

    def test_parse_failure(self):
        payload = STKCallbackPayload.model_validate({
            "Body": {
                "stkCallback": {
                    "MerchantRequestID": "mri-1",
                    "CheckoutRequestID": "cri-1",
                    "ResultCode": 1032,
                    "ResultDesc": "Cancelled",
                },
            },
        })
        assert payload.Body.stkCallback.ResultCode == 1032


class TestIMSIV2Response:
    def test_hashed_imsi_only(self):
        response = IMSIV2Response.model_validate(
            {"hashedImsi": "SYNTHETIC_HASHED_IMSI_VALUE"}
        )
        assert response.hashedImsi == "SYNTHETIC_HASHED_IMSI_VALUE"

    @pytest.mark.parametrize(
        "v1_field",
        ["imsi", "lastSwapDate", "msisdnRegistrationDate"],
    )
    def test_rejects_v1_age_and_swap_fields(self, v1_field):
        with pytest.raises(ValidationError):
            IMSIV2Response.model_validate(
                {"hashedImsi": "SYNTHETIC_HASHED_IMSI_VALUE", v1_field: "x"}
            )
