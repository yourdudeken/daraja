from typing import Any

from opentelemetry import trace
from opentelemetry.trace import Span as OTelSpan
from opentelemetry.trace import StatusCode

from daraja._version import __version__
from daraja.utils.redaction import redact, scrub_secrets


class Span:
    def set_attribute(self, key: str, value: Any) -> None:
        pass

    def add_event(self, name: str, attributes: dict[str, Any] | None = None) -> None:
        pass

    def record_exception(self, error: Exception) -> None:
        pass

    def set_status(self, code: str, message: str | None = None) -> None:
        pass

    def end(self) -> None:
        pass


class Tracer:
    def start_span(self, name: str, attributes: dict[str, Any] | None = None) -> Span:
        return Span()

    def with_span(self, name: str, attributes: dict[str, Any] | None = None) -> "SpanContext":
        return SpanContext(self, name, attributes)


class SpanContext:
    def __init__(self, tracer: Tracer, name: str, attributes: dict[str, Any] | None = None) -> None:
        self._tracer = tracer
        self._name = name
        self._attributes = attributes

    def __enter__(self) -> Span:
        self._span = self._tracer.start_span(self._name, self._attributes)
        return self._span

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> None:
        if exc_val is not None:
            self._span.record_exception(exc_val)
            self._span.set_status("error", str(exc_val))
        self._span.end()


class NoopTracer(Tracer):
    pass


class OTelSpanWrapper(Span):
    def __init__(self, span: OTelSpan) -> None:
        self._span = span

    def set_attribute(self, key: str, value: Any) -> None:
        self._span.set_attribute(key, redact(value, key))

    def add_event(self, name: str, attributes: dict[str, Any] | None = None) -> None:
        self._span.add_event(name, redact(attributes or {}))

    def record_exception(self, error: Exception) -> None:
        # Telemetry must not carry credentials or PII echoed in a message
        # (FR-18, NFR-03). Keep the original traceback for diagnostics.
        sanitized = RuntimeError(scrub_secrets(str(error)))
        sanitized.__traceback__ = error.__traceback__
        self._span.record_exception(sanitized)

    def set_status(self, code: str, message: str | None = None) -> None:
        if code == "error":
            self._span.set_status(
                StatusCode.ERROR, None if message is None else scrub_secrets(message)
            )
        else:
            self._span.set_status(StatusCode.OK)

    def end(self) -> None:
        self._span.end()


class OpenTelemetryTracer(Tracer):
    def __init__(self, name: str = "mpesa-sdk", version: str | None = None) -> None:
        self._tracer = trace.get_tracer(name, version or __version__)

    def start_span(self, name: str, attributes: dict[str, Any] | None = None) -> Span:
        span = self._tracer.start_span(name, attributes=attributes)
        return OTelSpanWrapper(span)


def create_tracer(logger: Any = None) -> Tracer:
    return OpenTelemetryTracer()


def with_span(tracer: Tracer, name: str, attributes: dict[str, Any] | None = None) -> SpanContext:
    return tracer.with_span(name, attributes)
