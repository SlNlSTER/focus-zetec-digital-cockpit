import { useEffect, useRef, useState } from "react";
import { Upload, Play, Pause, RotateCcw, Plus, Trash2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTelemetry } from "@/telemetry/provider";
import type {
  SignalMappingRule,
  TimestampFormat,
  UnitConversion,
} from "@/telemetry/recording-mapper";
import { formatPlaybackTime } from "@/telemetry/recording-playback";
import { SIGNAL_CATALOG } from "@/telemetry/signal-catalog";
import { SYNTHETIC_RECORDINGS } from "@/telemetry/synthetic-recordings";

const UNITS: UnitConversion[] = [
  "raw",
  "kmh",
  "bar_to_kpa",
  "psi_to_kpa",
  "kpa_to_psi",
  "bar_to_psi",
  "f_to_c",
  "km_to_mi",
  "mv_to_v",
  "ratio_to_pct",
  "mpg_us_to_uk",
  "l_per_100km_to_mpg_uk",
];
const TS_FORMATS: TimestampFormat[] = [
  "epoch_ms",
  "epoch_sec",
  "relative_ms",
  "relative_sec",
  "iso8601",
];

export function RecordingPanel() {
  const {
    source,
    telemetry,
    setSource,
    recordingName,
    recordingFormat,
    recordingDelimiter,
    recordingColumns,
    recordingPreviewRows,
    recordingFrameIndex,
    recordingFrameCount,
    recordingElapsedMs,
    recordingDurationMs,
    recordingEffectiveRate,
    recordingPlaying,
    recordingLoop,
    recordingRate,
    recordingError,
    mappingConfig,
    autoMapSummary,
    selectSyntheticRecording,
    loadRecordingText,
    updateMappingConfig,
    autoMapRecordingColumns,
    setRecordingPlaying,
    setRecordingLoop,
    setRecordingRate,
    restartRecording,
  } = useTelemetry();

  const fileRef = useRef<HTMLInputElement | null>(null);
  const [newRule, setNewRule] = useState<SignalMappingRule>({
    target: "speedMph",
    column: recordingColumns[0] ?? "speedMph",
    unit: "raw",
  });

  useEffect(() => {
    if (recordingColumns.length === 0) return;
    setNewRule((prev) => {
      if (recordingColumns.includes(prev.column)) return prev;
      const preferred =
        recordingColumns.find((col) => col !== mappingConfig.timestampColumn) ??
        recordingColumns[0] ?? "";
      return { ...prev, column: preferred };
    });
  }, [recordingColumns, mappingConfig.timestampColumn]);

  const matchingRuleCount = mappingConfig.rules.filter((r) =>
    recordingColumns.includes(r.column),
  ).length;
  const noActiveCsvRules = recordingFormat === "csv" && mappingConfig.rules.length === 0;
  const unmatchedCsvRules =
    recordingFormat === "csv" && mappingConfig.rules.length > 0 && matchingRuleCount === 0;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const fmt = file.name.toLowerCase().endsWith(".csv") ? "csv" : "json";
    loadRecordingText(file.name, text, fmt);
    setSource("recorded");
    e.target.value = "";
  };

  return (
    <div className="space-y-4">
      {telemetry.canDiagnostics && (
        <section aria-label="Backend CAN playback progress" className="space-y-1 border-b border-border pb-3 text-xs">
          <div className="font-semibold text-foreground">Offline CAN replay · RECORDED</div>
          <div className="cluster-mono text-muted-foreground">
            {formatPlaybackTime(telemetry.canDiagnostics.elapsedMs)} / {formatPlaybackTime(telemetry.canDiagnostics.durationMs)} · {telemetry.canDiagnostics.rate.toFixed(1)}x · {telemetry.canDiagnostics.finished ? "FINISHED" : telemetry.connectionState.toUpperCase()}
          </div>
        </section>
      )}
      {source !== "recorded" && (
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={() => setSource("recorded")}
          className="w-full py-1.5 rounded-md bg-primary text-primary-foreground font-semibold"
        >
          Switch Source to Recorded Playback
        </Button>
      )}

      {/* Synthetic Presets & File Import */}
      <section className="space-y-2">
        <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
          Offline Synthetic Recordings
        </h3>
        <div className="space-y-1.5">
          {SYNTHETIC_RECORDINGS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                selectSyntheticRecording(preset.id);
                setSource("recorded");
              }}
              className={`w-full text-left p-2 rounded-md border transition-colors ${
                recordingName === preset.name
                  ? "bg-primary/15 border-primary text-foreground"
                  : "bg-secondary/40 border-border hover:bg-secondary"
              }`}
            >
              <div className="font-semibold">{preset.name}</div>
              <div className="text-[10px] text-muted-foreground">{preset.description}</div>
            </button>
          ))}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".csv,.json"
          onChange={handleFileChange}
          aria-label="Import CSV or JSON Recording"
          className="hidden"
        />
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={() => fileRef.current?.click()}
          className="w-full py-1.5 rounded-md bg-secondary hover:bg-secondary/80 border border-border font-semibold inline-flex items-center justify-center gap-1.5"
        >
          <Upload className="w-3.5 h-3.5" />
          Import CSV / JSON File
        </Button>
        {recordingError && <div className="text-destructive text-[11px]">{recordingError}</div>}
      </section>

      {/* Clear mapping error when CSV has no active or matching rules */}
      {noActiveCsvRules && (
        <div
          role="alert"
          className="p-2.5 rounded-md bg-destructive/15 border border-destructive/50 text-destructive text-[11px] leading-snug"
        >
          <div className="font-semibold">No active signal mapping rules</div>
          <div>
            Map at least one parsed CSV column below to populate cluster signals. Until rules are
            added, all signals remain missing.
          </div>
        </div>
      )}
      {unmatchedCsvRules && (
        <div
          role="alert"
          className="p-2.5 rounded-md bg-destructive/15 border border-destructive/50 text-destructive text-[11px] leading-snug"
        >
          <div className="font-semibold">No mapping rules match this CSV</div>
          <div>
            None of the {mappingConfig.rules.length} active rule(s) match the parsed columns in{" "}
            {recordingName}. Select columns from the dropdown below.
          </div>
        </div>
      )}

      {/* Playback Controls */}
      <section className="p-2.5 rounded-lg bg-secondary/40 border border-border space-y-2">
        <div className="flex items-center justify-between cluster-mono text-[11px]">
          <span className="truncate font-semibold">{recordingName}</span>
          <span>
            Frame {recordingFrameIndex + 1}/{recordingFrameCount}
          </span>
        </div>
        <div
          data-testid="recording-timing"
          className="flex items-center justify-between cluster-mono text-[10px] text-muted-foreground"
        >
          <span>
            {formatPlaybackTime(recordingElapsedMs)} / {formatPlaybackTime(recordingDurationMs)}
          </span>
          <span>
            Rate:{" "}
            {recordingEffectiveRate > 0 ? `${recordingEffectiveRate.toFixed(1)}x` : "0.0x (Paused)"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => setRecordingPlaying(!recordingPlaying)}
            className="flex-1 py-1 bg-secondary border border-border font-semibold inline-flex items-center justify-center gap-1"
          >
            {recordingPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {recordingPlaying ? "Pause" : "Play"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={restartRecording}
            className="px-2 py-1 bg-secondary border border-border"
            aria-label="Restart Recording"
          >
            <RotateCcw className="w-3 h-3" />
          </Button>
          {[0.5, 1, 2].map((rate) => (
            <Button
              key={rate}
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setRecordingRate(rate)}
              className={`px-2 py-1 border text-[10px] font-bold ${
                recordingRate === rate
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-secondary/60 border-border"
              }`}
            >
              {rate}x
            </Button>
          ))}
        </div>
        <label className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>Loop playback</span>
          <input
            type="checkbox"
            checked={recordingLoop}
            onChange={(e) => setRecordingLoop(e.target.checked)}
            className="accent-primary"
          />
        </label>
      </section>

      {/* Imported Data Preview (first 5 rows) */}
      {recordingColumns.length > 0 && recordingPreviewRows.length > 0 && (
        <section className="space-y-1.5 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
              Row Preview (First {recordingPreviewRows.length} of {recordingFrameCount})
            </h3>
            <span className="cluster-mono text-[10px] text-muted-foreground">
              {recordingFormat === "csv"
                ? `CSV (${recordingDelimiter === ";" ? "semicolon ;" : "comma ,"}) · ${recordingColumns.length} cols`
                : `JSON · ${recordingColumns.length} keys`}
            </span>
          </div>
          <div className="overflow-x-auto rounded border border-border bg-background/60">
            <table className="w-full text-left border-collapse cluster-mono text-[10px]">
              <thead>
                <tr className="border-b border-border bg-secondary/50 text-muted-foreground">
                  <th className="px-1.5 py-1 font-semibold whitespace-nowrap">#</th>
                  {recordingColumns.map((col) => (
                    <th key={col} className="px-1.5 py-1 font-semibold whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recordingPreviewRows.map((row, rowIdx) => (
                  <tr key={rowIdx} className="border-b border-border/40 last:border-b-0">
                    <td className="px-1.5 py-1 text-muted-foreground">{rowIdx + 1}</td>
                    {recordingColumns.map((col) => {
                      const raw = row[col];
                      const text =
                        raw === null || raw === undefined
                          ? ""
                          : typeof raw === "object"
                            ? JSON.stringify(raw)
                            : String(raw).trim();
                      return (
                        <td
                          key={col}
                          className={`px-1.5 py-1 whitespace-nowrap max-w-[140px] truncate ${
                            text === "" ? "text-muted-foreground/60 italic" : "text-foreground"
                          }`}
                          title={text || "Missing"}
                        >
                          {text === "" ? "—" : text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Signal Mapping Configuration */}
      <section className="space-y-2 border-t border-border pt-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
            Signal Mapping Configuration
          </h3>
          {recordingFormat === "csv" && (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => autoMapRecordingColumns()}
              className="px-2 py-1 h-auto rounded bg-secondary hover:bg-secondary/80 border border-border text-[10px] font-semibold inline-flex items-center gap-1"
            >
              <Sparkles className="w-3 h-3" />
              Auto Map Columns
            </Button>
          )}
        </div>
        {recordingFormat === "csv" && autoMapSummary && (
          <div
            data-testid="auto-map-summary"
            className="p-2 rounded bg-primary/10 border border-primary/30 text-[10px] space-y-0.5 leading-snug"
          >
            <div className="font-semibold text-foreground">
              Auto-mapped {autoMapSummary.rules.length} signal column(s) for review
            </div>
            {autoMapSummary.unmatchedColumns.length > 0 && (
              <div className="text-muted-foreground">
                Unrecognised (left missing): {autoMapSummary.unmatchedColumns.join(", ")}
              </div>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-muted-foreground">Source ID</span>
            <input
              type="text"
              value={mappingConfig.sourceId}
              onChange={(e) => updateMappingConfig({ ...mappingConfig, sourceId: e.target.value })}
              className="w-full px-2 py-1 rounded bg-background border border-input cluster-mono text-[11px]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-muted-foreground">Timestamp Format</span>
            <select
              value={mappingConfig.timestampFormat}
              onChange={(e) =>
                updateMappingConfig({
                  ...mappingConfig,
                  timestampFormat: e.target.value as TimestampFormat,
                })
              }
              className="w-full px-2 py-1 rounded bg-background border border-input cluster-mono text-[11px]"
            >
              {TS_FORMATS.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-muted-foreground">Timestamp Column</span>
            <select
              aria-label="Timestamp Column"
              value={mappingConfig.timestampColumn}
              onChange={(e) =>
                updateMappingConfig({ ...mappingConfig, timestampColumn: e.target.value })
              }
              className="w-full px-2 py-1 rounded bg-background border border-input cluster-mono text-[11px]"
            >
              {!recordingColumns.includes(mappingConfig.timestampColumn) && (
                <option value={mappingConfig.timestampColumn}>
                  {mappingConfig.timestampColumn}
                </option>
              )}
              {recordingColumns.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-muted-foreground">Missing Tokens (CSV)</span>
            <input
              type="text"
              value={mappingConfig.missingTokens.join(",")}
              onChange={(e) =>
                updateMappingConfig({
                  ...mappingConfig,
                  missingTokens: e.target.value.split(",").map((s) => s.trim()),
                })
              }
              className="w-full px-2 py-1 rounded bg-background border border-input cluster-mono text-[11px]"
            />
          </label>
        </div>

        {/* Add Mapping Rule */}
        <div className="p-2 rounded bg-secondary/40 border border-border space-y-1.5">
          <div className="text-[10px] font-semibold uppercase text-muted-foreground">
            Add Signal Mapping Rule ({mappingConfig.rules.length} active)
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              aria-label="Target signal"
              value={newRule.target}
              onChange={(e) => setNewRule({ ...newRule, target: e.target.value })}
              className="px-1.5 py-1 rounded bg-background border border-input text-[11px]"
            >
              {SIGNAL_CATALOG.map((s) => (
                <option key={s.key} value={s.key}>{s.key}</option>
              ))}
            </select>
            <select
              aria-label="Source column"
              value={newRule.column}
              onChange={(e) => setNewRule({ ...newRule, column: e.target.value })}
              className="px-1.5 py-1 rounded bg-background border border-input cluster-mono text-[11px]"
            >
              {recordingColumns.length === 0 ? (
                <option value="">No columns parsed</option>
              ) : (
                recordingColumns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))
              )}
            </select>
            <select
              aria-label="Unit conversion"
              value={newRule.unit}
              onChange={(e) => setNewRule({ ...newRule, unit: e.target.value as UnitConversion })}
              className="px-1.5 py-1 rounded bg-background border border-input cluster-mono text-[11px]"
            >
              {UNITS.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
            <select
              aria-label="Independent timestamp column"
              value={newRule.timestampColumn ?? ""}
              onChange={(e) =>
                setNewRule((prev) => {
                  const next: SignalMappingRule = {
                    target: prev.target,
                    column: prev.column,
                    unit: prev.unit,
                  };
                  if (e.target.value.trim()) next.timestampColumn = e.target.value.trim();
                  return next;
                })
              }
              className="px-1.5 py-1 rounded bg-background border border-input cluster-mono text-[11px]"
            >
              <option value="">Frame timestamp</option>
              {recordingColumns.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => {
              if (!newRule.column.trim()) return;
              updateMappingConfig({
                ...mappingConfig,
                rules: [...mappingConfig.rules, { ...newRule, column: newRule.column.trim() }],
              });
            }}
            className="w-full py-1 bg-secondary border border-border font-semibold inline-flex items-center justify-center gap-1"
          >
            <Plus className="w-3 h-3" /> Add Rule
          </Button>
        </div>

        {mappingConfig.rules.length > 0 && (
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {mappingConfig.rules.map((r, i) => (
              <div
                key={`${r.target}-${r.column}-${i}`}
                className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-secondary/30 border border-border/60 cluster-mono text-[10px]"
              >
                <span className="truncate">
                  {r.column} → {r.target} ({r.unit})
                  {r.timestampColumn ? ` [${r.timestampColumn}]` : ""}
                </span>
                <button
                  type="button"
                  aria-label={`Remove mapping ${r.target}`}
                  onClick={() =>
                    updateMappingConfig({
                      ...mappingConfig,
                      rules: mappingConfig.rules.filter((_, idx) => idx !== i),
                    })
                  }
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}