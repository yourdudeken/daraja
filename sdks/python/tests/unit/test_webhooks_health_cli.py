"""Tests for webhook manager, retry queues, health endpoint, and CLI."""

import json
import os
import stat
import sys
import time
from decimal import Decimal

import pytest

from daraja.health import create_health_endpoint
from daraja.webhooks import (
    PersistentWebhookRetryQueue,
    WebhookManager,
    WebhookRetryQueue,
    default_queue_path,
)
from tests.fixtures.callback_payloads import STK_CALLBACK_FAILED, STK_CALLBACK_SUCCESS


class TestWebhookManager:
    def test_on_and_emit(self):
        manager = WebhookManager(verify_signature=False)
        received = []

        def handler(event_type, payload):
            received.append((event_type, payload))

        manager.on("stk:callback", handler)
        manager.emit("stk:callback", {"ok": True})
        assert received == [("stk:callback", {"ok": True})]

    def test_emit_no_handlers_does_not_raise(self):
        manager = WebhookManager(verify_signature=False)
        manager.emit("unknown:event", {})  # should not raise

    def test_off_removes_handler(self):
        manager = WebhookManager(verify_signature=False)
        received = []

        def handler(event_type, payload):
            received.append(payload)

        manager.on("evt", handler)
        manager.off("evt", handler)
        manager.emit("evt", {"x": 1})
        assert received == []

    def test_handler_error_is_raised(self):
        manager = WebhookManager(verify_signature=False)

        def bad_handler(event_type, payload):
            raise RuntimeError("boom")

        manager.on("evt", bad_handler)
        with pytest.raises(RuntimeError, match="boom"):
            manager.emit("evt", {})

    def test_parse_stk_callback_success(self):
        manager = WebhookManager()
        result = manager.parse_stk_callback(STK_CALLBACK_SUCCESS)
        assert result["success"] is True
        assert result["merchant_request_id"] == "29115-34620561-1"
        assert result["checkout_request_id"] == "ws_CO_191220191020363925"
        assert result["result_code"] == 0
        assert result["amount"] == Decimal("1")
        assert result["receipt_number"] == "NLJ7RT61SV"
        assert result["transaction_date"] == "20191219102115"
        assert result["phone_number"] == "254708374149"

    def test_parse_stk_callback_amount_is_exact_decimal(self):
        """The parsed amount must not go through a float.

        `Decimal("100.10") == 100.10` is False, so this fails if the amount is
        parsed with `float()`.
        """
        payload = json.loads(json.dumps(STK_CALLBACK_SUCCESS))
        payload["Body"]["stkCallback"]["CallbackMetadata"]["Item"][0]["Value"] = 100.10

        result = WebhookManager().parse_stk_callback(payload)

        assert isinstance(result["amount"], Decimal)
        assert result["amount"] == Decimal("100.10")

    def test_parse_stk_callback_non_numeric_amount_raises_value_error(self):
        """A malformed amount stays a `ValueError`, like the `float()` parsing it replaced."""
        payload = json.loads(json.dumps(STK_CALLBACK_SUCCESS))
        payload["Body"]["stkCallback"]["CallbackMetadata"]["Item"][0]["Value"] = "not-a-number"

        with pytest.raises(ValueError, match="not a valid decimal amount"):
            WebhookManager().parse_stk_callback(payload)

    def test_parse_stk_callback_failed(self):
        manager = WebhookManager()
        result = manager.parse_stk_callback(STK_CALLBACK_FAILED)
        assert result["success"] is False
        assert result["result_code"] == 1032
        assert "amount" not in result

    def test_parse_c2b_validation_response(self):
        manager = WebhookManager()
        assert manager.parse_c2b_validation_response(True) == {
            "ResultCode": "0",
            "ResultDesc": "Accepted",
        }
        assert manager.parse_c2b_validation_response(False) == {
            "ResultCode": "C2B00011",
            "ResultDesc": "Rejected",
        }

    def test_verify_signature(self):
        manager = WebhookManager()
        payload = '{"hello": "world"}'
        secret = "my-secret"
        import hashlib
        import hmac

        expected = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
        assert manager.verify_signature(payload, expected, secret) is True
        assert manager.verify_signature(payload, "wrong", secret) is False


class RaisingManager:
    """A webhook manager whose verified dispatch always raises, for retry/DLQ paths."""

    def emit(self, event_type, payload, context=None):
        raise RuntimeError("boom")

    def dispatch_verified_event(self, event_type, payload):
        raise RuntimeError("boom")


class TestWebhookRetryQueue:
    def test_enqueue_and_deliver(self):
        manager = WebhookManager()
        received = []

        def handler(event_type, payload):
            received.append(payload)

        manager.on("evt", handler)
        queue = WebhookRetryQueue(manager, max_retries=1)
        queue.enqueue("evt", {"x": 1})
        # Wait for the background thread to process
        deadline = time.monotonic() + 2
        while not received and time.monotonic() < deadline:
            time.sleep(0.05)
        assert received == [{"x": 1}]

    def test_dead_letter_queue_after_failures(self):
        queue = WebhookRetryQueue(RaisingManager(), max_retries=1)
        queue.enqueue("evt", {"x": 1})
        deadline = time.monotonic() + 2
        while not queue.get_dead_letter_queue() and time.monotonic() < deadline:
            time.sleep(0.05)
        dlq = queue.get_dead_letter_queue()
        assert len(dlq) == 1
        assert dlq[0].event == "evt"
        assert dlq[0].attempts == 1
        assert dlq[0].last_error == "boom"


class TestPersistentWebhookRetryQueue:
    def test_enqueue_and_deliver(self, tmp_path):
        manager = WebhookManager()
        received = []

        def handler(event_type, payload):
            received.append(payload)

        manager.on("evt", handler)
        db_path = str(tmp_path / "queue.db")
        queue = PersistentWebhookRetryQueue(manager, db_path=db_path, max_retries=1)
        queue.enqueue("evt", {"x": 1})
        deadline = time.monotonic() + 2
        while not received and time.monotonic() < deadline:
            time.sleep(0.05)
        assert received == [{"x": 1}]
        assert queue.get_queue_size() == 0
        queue.close()

    def test_moves_to_dlq_after_max_retries(self, tmp_path):
        db_path = str(tmp_path / "queue.db")
        queue = PersistentWebhookRetryQueue(RaisingManager(), db_path=db_path, max_retries=1)
        queue.enqueue("evt", {"x": 1})
        deadline = time.monotonic() + 2
        while not queue.get_dead_letter_queue() and time.monotonic() < deadline:
            time.sleep(0.05)
        dlq = queue.get_dead_letter_queue()
        assert len(dlq) == 1
        assert dlq[0].event == "evt"
        assert dlq[0].payload == {"x": 1}
        assert dlq[0].attempts == 1
        assert dlq[0].last_error == "boom"
        queue.close()

    def test_default_db_path_is_app_data_not_cwd(self, tmp_path, monkeypatch):
        # No explicit path: use the documented application-data directory, never
        # an implicit CWD file.
        monkeypatch.chdir(tmp_path)
        monkeypatch.setattr(sys, "platform", "linux")
        monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "xdg"))
        manager = WebhookManager()
        queue = PersistentWebhookRetryQueue(manager, max_retries=1)
        assert queue._db_path == os.path.join(
            str(tmp_path / "xdg"), "mpesa-sdk", "mpesa-webhook-queue.db"
        )
        assert default_queue_path() == queue._db_path
        assert os.path.dirname(queue._db_path) != str(tmp_path)
        queue.close()

    @pytest.mark.skipif(os.name == "nt", reason="POSIX mode bits are not enforced on Windows")
    def test_default_db_path_creates_owner_only_directory(self, tmp_path, monkeypatch):
        monkeypatch.setattr(sys, "platform", "linux")
        monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "xdg"))
        manager = WebhookManager()
        queue = PersistentWebhookRetryQueue(manager, max_retries=1)
        # Touching the queue creates the file (and its directory) on demand.
        queue.get_queue_size()
        directory = os.path.dirname(queue._db_path)
        assert os.path.isdir(directory)
        assert stat.S_IMODE(os.stat(directory).st_mode) == 0o700
        queue.close()


class TestHealthEndpoint:
    def test_healthy_when_token_valid(self):
        class FakeClient:
            environment = "sandbox"

            def check_token(self) -> bool:
                return True

        health = create_health_endpoint(FakeClient())  # type: ignore[arg-type]
        result = health()
        assert result["status"] == "healthy"
        assert result["tokenOk"] is True
        assert result["environment"] == "sandbox"
        assert result["runtime"]["name"] == "python"
        assert "checkedAt" in result
        assert set(result) == {"status", "tokenOk", "environment", "runtime", "checkedAt"}

    def test_degraded_when_token_fails(self):
        class FakeClient:
            environment = "production"

            def check_token(self) -> bool:
                return False

        health = create_health_endpoint(FakeClient())  # type: ignore[arg-type]
        result = health()
        assert result["status"] == "degraded"
        assert result["tokenOk"] is False
        assert result["environment"] == "production"


class TestCli:
    def test_build_parser_has_commands(self):
        from daraja.cli import build_parser

        parser = build_parser()
        subparsers = parser._subparsers._group_actions[0].choices
        assert set(subparsers) == {
            "token",
            "health",
            "stk-push",
            "stk-query",
            "transaction-status",
            "account-balance",
        }

    def test_require_raises_on_missing(self):
        from daraja.cli import _require

        with pytest.raises(ValueError):
            _require(None, "x")
        with pytest.raises(ValueError):
            _require("", "x")
        _require("a", "b")  # should not raise

    def test_print_outputs_json(self, capsys):
        from daraja.cli import _print

        _print({"a": 1})
        captured = capsys.readouterr()
        assert json.loads(captured.out) == {"a": 1}

    def test_cmd_token_missing_args(self):
        from daraja.cli import cmd_token

        class Args:
            consumer_key = None
            consumer_secret = "cs"
            env = "sandbox"

        with pytest.raises(ValueError):
            cmd_token(Args())

    def test_cmd_health_unhealthy_exits(self):
        from daraja.cli import cmd_health

        class Args:
            consumer_key = "ck"
            consumer_secret = "cs"
            env = "sandbox"

        with pytest.raises(SystemExit) as exc_info:
            cmd_health(Args())
        assert exc_info.value.code == 1

    def test_main_prints_error_on_failure(self, capsys):
        from daraja.cli import main

        with pytest.raises(SystemExit) as exc_info:
            main(["token", "--consumer-key", "ck", "--consumer-secret", "cs"])
        assert exc_info.value.code == 1
        captured = capsys.readouterr()
        assert "Error:" in captured.err


class TestCliSecrets:
    def test_resolves_from_environment(self, monkeypatch):
        from daraja.cli import resolve_cli_secrets

        monkeypatch.setenv("DARAJA_CONSUMER_KEY", "env-key")
        monkeypatch.setenv("DARAJA_CONSUMER_SECRET", "env-secret")
        secrets = resolve_cli_secrets()
        assert secrets["consumer_key"] == "env-key"
        assert secrets["consumer_secret"] == "env-secret"

    def test_argv_overrides_environment(self, monkeypatch):
        from daraja.cli import resolve_cli_secrets

        monkeypatch.setenv("DARAJA_CONSUMER_KEY", "env-key")
        secrets = resolve_cli_secrets(consumer_key="argv-key")
        assert secrets["consumer_key"] == "argv-key"

    def test_resolves_from_file_with_snake_and_camel_keys(self, tmp_path):
        from daraja.cli import resolve_cli_secrets

        path = tmp_path / "secrets.json"
        path.write_text(
            json.dumps({"consumer_key": "file-key", "consumerSecret": "file-secret"}),
            encoding="utf-8",
        )
        secrets = resolve_cli_secrets(secrets_file=str(path))
        assert secrets["consumer_key"] == "file-key"
        assert secrets["consumer_secret"] == "file-secret"

    def test_resolves_from_stdin(self, monkeypatch):
        from daraja import cli

        monkeypatch.setattr(
            "sys.stdin", __import__("io").StringIO(json.dumps({"consumer_key": "stdin-key"}))
        )
        monkeypatch.setattr(cli, "_stdin_consumed", False)
        secrets = cli.resolve_cli_secrets(secrets_stdin=True)
        assert secrets["consumer_key"] == "stdin-key"

    def test_rejects_unreadable_file_without_echoing_path(self):
        from daraja.cli import resolve_cli_secrets

        with pytest.raises(ValueError, match="unable to read --secrets-file"):
            resolve_cli_secrets(secrets_file="definitely-not-here.json")

    def test_rejects_invalid_json(self, tmp_path):
        from daraja.cli import resolve_cli_secrets

        path = tmp_path / "secrets.json"
        path.write_text("{not json", encoding="utf-8")
        with pytest.raises(ValueError, match="not valid JSON"):
            resolve_cli_secrets(secrets_file=str(path))

    def test_rejects_non_object_document(self, tmp_path):
        from daraja.cli import resolve_cli_secrets

        path = tmp_path / "secrets.json"
        path.write_text(json.dumps([1, 2, 3]), encoding="utf-8")
        with pytest.raises(ValueError, match="must be a JSON object"):
            resolve_cli_secrets(secrets_file=str(path))

    def test_rejects_both_sources(self):
        from daraja.cli import resolve_cli_secrets

        with pytest.raises(ValueError, match="not both"):
            resolve_cli_secrets(secrets_file="x.json", secrets_stdin=True)

    def test_require_secret_lists_channels_and_not_value(self):
        from daraja.cli import require_secret

        with pytest.raises(ValueError) as exc_info:
            require_secret(None, "Consumer key", "consumer_key", "--consumer-key")
        message = str(exc_info.value)
        assert "Consumer key is required" in message
        assert "--consumer-key" in message
        assert "--secrets-file" in message
        assert "--secrets-stdin" in message
        assert "DARAJA_CONSUMER_KEY" in message

    def test_token_command_hides_token_by_default(self, monkeypatch, capsys):
        from daraja import cli

        class FakeClient:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def get_access_token(self):
                return "secret-token-value"

        monkeypatch.setattr(cli, "Mpesa", lambda config: FakeClient())
        monkeypatch.setenv("DARAJA_CONSUMER_KEY", "env-key")
        monkeypatch.setenv("DARAJA_CONSUMER_SECRET", "env-secret")
        cli.cmd_token(type("Args", (), {"env": "sandbox"})())
        out = capsys.readouterr().out
        assert "secret-token-value" not in out
        assert json.loads(out)["token_received"] is True

    def test_token_command_prints_token_with_show_token(self, monkeypatch, capsys):
        from daraja import cli

        class FakeClient:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def get_access_token(self):
                return "secret-token-value"

        monkeypatch.setattr(cli, "Mpesa", lambda config: FakeClient())
        monkeypatch.setenv("DARAJA_CONSUMER_KEY", "env-key")
        monkeypatch.setenv("DARAJA_CONSUMER_SECRET", "env-secret")
        cli.cmd_token(type("Args", (), {"env": "sandbox", "show_token": True})())
        out = capsys.readouterr().out
        assert json.loads(out)["access_token"] == "secret-token-value"
