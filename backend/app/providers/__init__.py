"""Pluggable read-only telemetry providers."""

from .base import TelemetryProvider
from .simulated import SimulatedEcoBoostProvider

__all__ = ["TelemetryProvider", "SimulatedEcoBoostProvider"]