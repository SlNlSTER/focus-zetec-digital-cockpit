"""Abstract read-only telemetry provider boundary.

Future vehicle telemetry adapters (e.g., SocketCAN / OBD-II readers on Raspberry Pi)
implement this exact read-only contract without changing the WebSocket transport or UI.
No write/actuation methods are permitted on this interface.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from app.models import DataOrigin, TelemetryFrame


class TelemetryProvider(ABC):
    """Read-only provider interface for instrument cluster telemetry."""

    @property
    @abstractmethod
    def provider_id(self) -> str:
        """Unique identifier for logging and health inspection."""

    @property
    @abstractmethod
    def data_origin(self) -> DataOrigin:
        """Returns 'simulated' for bench simulators or 'vehicle' for real hardware."""

    @abstractmethod
    def sample(self, dt_sec: float, now_ms: int) -> TelemetryFrame:
        """Produce the next validated read-only telemetry frame."""