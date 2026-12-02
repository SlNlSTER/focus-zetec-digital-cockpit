import { useMemo, useState } from "react";
import type { ProcessedTelemetry } from "@/telemetry/types";
import { filterCanEntries, mappingCategoryLabel, mappingDiagnosticCategory, summarizeCanDiagnostics } from "@/telemetry/can-diagnostics";
import { formatPlaybackTime } from "@/telemetry/recording-playback";

export function CanMappingDiagnostics({ telemetry, navigationEnabled, onNavigationEnabledChange }: {
  telemetry: ProcessedTelemetry;
  navigationEnabled?: boolean;
  onNavigationEnabledChange?: (enabled: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const diagnostics = telemetry.canDiagnostics;
  const entries = useMemo(() => filterCanEntries(diagnostics?.entries ?? [], search, status, telemetry), [diagnostics, search, status, telemetry]);
  const summary = useMemo(() => summarizeCanDiagnostics(diagnostics?.entries ?? [], telemetry), [diagnostics, telemetry]);
  if (!diagnostics) return null;
  return <section aria-label="Offline CAN mapping diagnostics" className="space-y-3 border-t border-border pt-3">
    <h3 className="font-semibold uppercase text-foreground">Offline CAN mapping diagnostics</h3>
    {onNavigationEnabledChange && <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      Prerecorded UI navigation
      <input type="checkbox" aria-label="Enable prerecorded UI navigation" checked={navigationEnabled ?? false} onChange={e => onNavigationEnabledChange(e.target.checked)} className="accent-primary" />
    </label>}
    <div className="cluster-mono text-[10px] text-muted-foreground space-y-1 break-words">
      <div>{telemetry.providerId} · {telemetry.dataOrigin.toUpperCase()}</div>
      <div>{diagnostics.files.join(" · ")} · {diagnostics.format} v{diagnostics.version}</div>
      <div>{diagnostics.definitionCount} definitions · {diagnostics.entries.filter(e => e.definitionStatus === "software_verified").length} software-tested · Zetec compatibility UNVERIFIED</div>
      <div>{summary.active} active · {summary.absentSupported} supported (absent from recording) · {summary.stale} stale · {summary.invalid} invalid</div>
      <div>{summary.unverified} unverified · {summary.unsupported} unsupported · {summary.disabled} disabled</div>
      <div>{diagnostics.malformedRecords} malformed records · {diagnostics.conflicts} source conflicts</div>
      <div>{formatPlaybackTime(diagnostics.elapsedMs)} / {formatPlaybackTime(diagnostics.durationMs)} · {diagnostics.rate.toFixed(1)}x · {diagnostics.finished ? "FINISHED" : telemetry.connectionState.toUpperCase()}</div>
    </div>
    <div className="grid grid-cols-2 gap-2">
      <input aria-label="Search CAN mappings" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search mappings" className="min-w-0 rounded border border-input bg-background text-foreground px-2 py-1.5 text-xs" />
      <select aria-label="Filter CAN mappings" value={status} onChange={e => setStatus(e.target.value)} className="min-w-0 rounded border border-input bg-background text-foreground px-2 py-1.5 text-xs">
        <option value="all">All definitions</option>
        <option value="active">Supported · active</option>
        <option value="absent_supported">Supported · absent from recording</option>
        <option value="stale">Supported · stale</option>
        <option value="invalid">Supported · invalid</option>
        <option value="software_verified">All software-tested</option>
        <option value="unverified">Unverified (not decoded)</option>
        <option value="unsupported">Unsupported (excluded)</option>
        <option value="disabled">Disabled in vendor file</option>
        <option value="excluded_policy">All unverified / excluded</option>
      </select>
    </div>
    <div className="text-[10px] text-muted-foreground">{entries.length} matching definitions</div>
    <div className="divide-y divide-border">
      {entries.map(e => {
        const category = mappingDiagnosticCategory(e, telemetry);
        return <div key={e.key} className="py-2 space-y-1 text-[10px]">
        <div className="flex justify-between gap-2"><span className="font-semibold text-foreground break-all">{e.name}</span><span className="cluster-mono text-foreground shrink-0">{e.value === null ? "--" : Number(e.value.toFixed(3))} {e.unit}</span></div>
        <div className="text-muted-foreground break-words">{e.network} · {e.target || "Decoded-only / unavailable"}</div>
        <div className="text-muted-foreground">{mappingCategoryLabel(category)} · ts: {e.timestamp ?? "--"}</div>
        <div className="text-muted-foreground break-words">{e.reason}</div>
      </div>;
      })}
    </div>
  </section>;
}
