import json
from decimal import Decimal
from pathlib import Path

import pytest

from daraja.exceptions import ValidationError
from daraja.services import AccountBalanceService
from tests.fixtures.callback_payloads import ACCOUNT_BALANCE_RESULT


class TestAccountBalanceParseBalanceString:
    def test_parses_documented_balance_string(self):
        balance_str = (
            "Working Account|KES|700000.00|700000.00|0.00|0.00"
            "&Float Account|KES|0.00|0.00|0.00|0.00"
            "&Utility Account|KES|228037.00|228037.00|0.00|0.00"
            "&Charges Paid Account|KES|-1540.00|-1540.00|0.00|0.00"
            "&Organization Settlement Account|KES|0.00|0.00|0.00|0.00"
        )

        result = AccountBalanceService.parse_balance_string(balance_str)

        assert result.workingAccount.accountName == "Working Account"
        assert result.workingAccount.currency == "KES"
        assert result.workingAccount.availableBalance == Decimal("700000.00")
        assert result.workingAccount.unclearedFunds == Decimal("700000.00")
        assert result.workingAccount.reservedFunds == Decimal("0.00")
        assert result.workingAccount.unmappedValue == Decimal("0.00")

        assert result.floatAccount is not None
        assert result.utilityAccount.currency == "KES"
        assert result.chargesPaidAccount.availableBalance == Decimal("-1540.00")
        assert result.organizationSettlementAccount is not None
        assert result.organizationSettlementAccount.accountName == "Organization Settlement Account"

    def test_balances_are_exact_decimals(self):
        """Balances must not round-trip through binary floats.

        `Decimal("100.10") == 100.10` is False, so this fails if the field is
        parsed with `float()`.
        """
        balance_str = "Working Account|KES|100.10|1000000.05|0.00|0.00"

        result = AccountBalanceService.parse_balance_string(balance_str)

        assert isinstance(result.workingAccount.availableBalance, Decimal)
        assert result.workingAccount.availableBalance == Decimal("100.10")
        assert result.workingAccount.unclearedFunds == Decimal("1000000.05")
        assert str(result.workingAccount.availableBalance) == "100.10"

    def test_exposes_sixth_part_as_unmapped_value(self):
        balance_str = "Working Account|KES|100.10|20.20|0.00|7.77"

        result = AccountBalanceService.parse_balance_string(balance_str)

        assert result.workingAccount is not None
        assert result.workingAccount.unmappedValue == Decimal("7.77")
        assert result.workingAccount.unmappedValue != result.workingAccount.reservedFunds

    def test_rejects_record_with_too_few_parts(self):
        # Five fields: the sixth (unmapped) is missing, so the record is
        # incomplete rather than safe to parse.
        with pytest.raises(ValidationError, match="expected 6"):
            AccountBalanceService.parse_balance_string(
                "Working Account|KES|100.10|20.20|0.00"
            )

    def test_rejects_record_with_too_many_parts(self):
        with pytest.raises(ValidationError, match="expected 6"):
            AccountBalanceService.parse_balance_string(
                "Working Account|KES|100.10|20.20|0.00|7.77|extra"
            )

    def test_rejects_non_decimal_balance(self):
        with pytest.raises(ValidationError, match="non-decimal"):
            AccountBalanceService.parse_balance_string(
                "Working Account|KES|not-a-number|20.20|0.00|7.77"
            )

    def test_rejects_non_decimal_sixth_field(self):
        with pytest.raises(ValidationError, match="non-decimal"):
            AccountBalanceService.parse_balance_string(
                "Working Account|KES|100.10|20.20|0.00|not-a-number"
            )

    @pytest.mark.parametrize("value", ["1E3", " 1.00 ", "+1.00", "NaN", "Infinity"])
    def test_rejects_non_canonical_decimal_spellings(self, value):
        # Both SDKs accept only plain decimal strings; exponent notation,
        # surrounding whitespace, and a leading plus are not canonical.
        with pytest.raises(ValidationError, match="non-decimal"):
            AccountBalanceService.parse_balance_string(
                f"Working Account|KES|100.10|20.20|0.00|{value}"
            )

    def test_parses_canonical_ac10_fixture(self):
        fixture_path = (
            Path(__file__).resolve().parents[1]
            / "fixtures"
            / "canonical_payloads.json"
        )
        fixture = json.loads(fixture_path.read_text(encoding="utf-8"))["fixtures"][
            "account_balance_six_part"
        ]

        result = AccountBalanceService.parse_balance_string(
            fixture["resultParameterValue"]
        )

        assert result.workingAccount is not None
        assert str(result.workingAccount.availableBalance) == fixture["parsed"][
            "availableBalance"
        ]
        assert str(result.workingAccount.unclearedFunds) == fixture["parsed"][
            "unclearedFunds"
        ]
        assert str(result.workingAccount.reservedFunds) == fixture["parsed"][
            "reservedFunds"
        ]
        assert str(result.workingAccount.unmappedValue) == fixture["parsed"][
            "unmappedValue"
        ]

    def test_rejects_malformed_string(self):
        with pytest.raises(ValidationError):
            AccountBalanceService.parse_balance_string("not-a-balance")


class TestAccountBalanceParseCallback:
    def test_parses_callback_payload(self):
        result = AccountBalanceService.parse_callback(ACCOUNT_BALANCE_RESULT)

        assert result["success"] is True
        assert result["resultCode"] == 0
        assert result["resultDescription"] == "The service request is processed successfully"
        balances = result["balances"]
        assert balances.workingAccount.currency == "KES"
        assert balances.utilityAccount.availableBalance == Decimal("228037.00")

    def test_no_balances_when_param_missing(self):
        payload = {
            "Result": {
                "ResultType": "0",
                "ResultCode": "0",
                "ResultDesc": "ok",
                "OriginatorConversationID": "oid",
                "ConversationID": "cid",
                "TransactionID": "tid",
                "ResultParameters": {
                    "ResultParameter": [{"Key": "BOCompletedTime", "Value": "20200109125710"}]
                },
            }
        }

        result = AccountBalanceService.parse_callback(payload)

        assert result["success"] is True
        assert result["balances"] is None

    def test_rejects_missing_result_object(self):
        with pytest.raises(ValidationError, match="must contain a Result object"):
            AccountBalanceService.parse_callback({})

    def test_rejects_invalid_result_shape_without_raw_payload(self):
        with pytest.raises(ValidationError, match="account balance callback payload") as exc_info:
            AccountBalanceService.parse_callback(
                {"Result": {"ResultCode": "0", "ResultDesc": "ok", "secret": "customer-data"}}
            )
        err = exc_info.value
        assert err.raw_response is None
        assert "customer-data" not in str(err)
