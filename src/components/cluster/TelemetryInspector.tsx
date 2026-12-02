import { useState } from "react";
import { CanMappingDiagnostics } from "./CanMappingDiagnostics";
import {
  SIGNAL_CATALOG,
  type DiagnosticSourceType,
  type SignalCategory,
  type SignalMetadata,
} from "@/telemetry/signal-catalog";
import type {
  DoorStatusState,
  ProcessedTelemetry,
  SignalKey,
  SignalValue,
  TripComputerData,
  WarningLightsState,
} from "@/telemetry/types";

const CATEGORIES: { id: "all" | SignalCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "core", label: "Core" },
  { id: "powertrain", label: "Powertrain" },
  { id: "status", label: "Status" },
  { id: "warnings", label: "Warnings" },
  { id: "doors", label: "Doors" },
  { id: "trip", label: "Trip" },
];

const CLASS_LABEL: Record<DiagnosticSourceType, string> = {
  "standard-obd2": "OBD-II",
  "manufacturer-specific": "FORD",
  calculated: "CALC",
};

function resolveSignal(telemetry: ProcessedTelemetry, meta: SignalMetadata): SignalValue<unknown> {
  if (meta.key.startsWith("warnings.")) {
    const k = meta.key.slice("warnings.".length) as keyof WarningLightsState;
    return telemetry.warningSignals[k];
  }
  if (meta.key.startsWith("doors.")) {
    const k = meta.key.slice("doors.".length) as keyof DoorStatusState;
    return telemetry.doorSignals[k];
  }
  if (meta.key.startsWith("trip.")) {
    const k = meta.key.slice("trip.".length) as keyof TripComputerData;
    return telemetry.tripSignals[k];
  }
  return telemetry[meta.key as SignalKey];
}

function formatValue(val: unknown): string {
  if (val === null || val === undefined) return "--";
  if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
  if (typeof val === "number") return Number.isInteger(val) ? String(val) : val.toFixed(2);
  return String(val);
}

export function TelemetryInspector({ telemetry, navigationEnabled = false, onNavigationEnabledChange }: {
  telemetry: ProcessedTelemetry;
  navigationEnabled?: boolean;
  onNavigationEnabledChange?: (enabled: boolean) => void;
}) {
  const [category, setCategory] = useState<"all" | SignalCategory>("all");
  const rows =
    category === "all"
      ? SIGNAL_CATALOG
      : SIGNAL_CATALOG.filter((item) => item.category === category);
  const isCanReplay = telemetry.providerId.startsWith("recorded:can-replay:");
  const calculatedCount = SIGNAL_CATALOG.filter(
    (meta) => resolveSignal(telemetry, meta).derivation === "calculated",
  ).length;

  return (
    <div className="space-y-3">
      <CanMappingDiagnostics telemetry={telemetry} navigationEnabled={navigationEnabled} {...(onNavigationEnabledChange ? { onNavigationEnabledChange } : {})} />
      <div className="flex flex-wrap gap-1">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={`px-2 py-1 rounded text-[10px] font-semibold uppercase border transition-colors ${
              category === c.id
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-secondary/50 text-muted-foreground border-border hover:bg-secondary"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="text-[10px] cluster-mono text-muted-foreground flex justify-between">
        <span>
          Showing {rows.length} · Calc: {calculatedCount}
        </span>
        <span>Origin: {telemetry.dataOrigin.toUpperCase()}</span>
      </div>

      <div className="space-y-1.5" aria-label="Telemetry Signal Inspector List">
        {rows.map((meta) => {
          const sig = resolveSignal(telemetry, meta);
          const sourceBadge =
            sig.derivation === "calculated"
              ? "CALCULATED"
              : isCanReplay && sig.derivation === "decoded" && sig.status !== "missing"
                ? "DECODED CAN"
                : telemetry.dataOrigin;
          const statusColor =
            sig.status === "valid"
              ? "text-emerald-400"
              : sig.status === "invalid"
                ? "text-destructive"
                : "text-amber-400";
          return (
            <div
              key={meta.key}
              className="p-2 rounded-md bg-secondary/40 border border-border/80 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground truncate">{meta.label}</span>
                <span className="cluster-mono font-bold text-foreground shrink-0">
                  {formatValue(sig.value)} {meta.unit !== "bool" && meta.unit !== "state" ? meta.unit : ""}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 cluster-mono text-[10px] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span>{CLASS_LABEL[meta.classification]}</span>
                  <span>·</span>
                  <span
                    className={
                      sig.derivation === "calculated"
                        ? "text-primary font-semibold"
                        : isCanReplay && sig.status !== "missing"
                          ? "text-emerald-400/90 font-semibold"
                          : ""
                    }
                  >
                    {sourceBadge}
                  </span>
                </span>
                <span className={`font-bold uppercase ${statusColor}`}>{sig.status}</span>
              </div>
              <div className="flex items-center justify-between gap-2 cluster-mono text-[10px] text-muted-foreground">
                <span>ts: {sig.updatedAt > 0 ? sig.updatedAt : "--"}</span>
                <span>
                  age: {Number.isFinite(sig.ageMs) ? `${Math.round(sig.ageMs)}ms` : "--"}
                </span>
              </div>
              {sig.reason && sig.status !== "valid" && (
                <div className="text-[10px] text-amber-400 truncate">{sig.reason}</div>
              )}
            </div>
          );
        })}
      </div>

      {/* Structured Warning Messages Section */}
      <div className="pt-2 border-t border-border space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-muted-foreground">
          <span>Warning Messages ({telemetry.messages.length})</span>
          <span className="cluster-mono text-[10px]">{telemetry.messagesSignal.status}</span>
        </div>
        {telemetry.messages.length === 0 ? (
          <div className="text-[11px] text-muted-foreground">No active structured messages.</div>
        ) : (
          telemetry.messages.map((msg) => (
            <div key={msg.id} className="p-2 rounded bg-secondary/50 border border-border space-y-0.5">
              <div className="flex justify-between font-semibold">
                <span>{msg.title}</span>
                <span className="cluster-mono text-[10px] uppercase">{msg.severity}</span>
              </div>
              <div className="cluster-mono text-[10px] text-muted-foreground">
                {msg.code} · ts: {msg.timestamp}
              </div>
              {msg.detail && <div className="text-[10px] text-muted-foreground">{msg.detail}</div>}
            </div>
          ))
        )}
      </div>
    </div>
  );
}