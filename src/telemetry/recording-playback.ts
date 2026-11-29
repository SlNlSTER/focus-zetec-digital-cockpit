import { lookupPath, parseTimestampMs, type TimestampFormat } from "./recording-mapper";

export interface RecordingTimeline {
  /** Monotonic non-decreasing offset in ms from the first frame for every row. */
  offsets: number[];
  /** Total span from the first frame to the last frame in ms. */
  durationMs: number;
  /** Loop cycle length (durationMs + tail step so the final frame is visible before wrapping). */
  loopCycleMs: number;
  /** True when at least one row supplied a parseable source timestamp. */
  hasSourceTimestamps: boolean;
}

export interface PlaybackAdvanceResult {
  elapsedMs: number;
  frameIndex: number;
  wrapped: boolean;
  finished: boolean;
}

const DEFAULT_FALLBACK_STEP_MS = 1000;
const MIN_TAIL_STEP_MS = 30;
const MAX_TAIL_STEP_MS = 1000;

/**
 * Extracts a monotonic millisecond timeline from parsed recording rows using
 * the configured timestamp column and format (e.g. FORScan `time(ms)` / `relative_ms`).
 * Handles duplicate timestamps, irregular intervals, and missing timestamp cells.
 */
export function buildRecordingTimeline(
  rows: Record<string, unknown>[],
  timestampColumn: string,
  timestampFormat: TimestampFormat,
  fallbackStepMs = DEFAULT_FALLBACK_STEP_MS,
): RecordingTimeline {
  if (rows.length === 0) {
    return { offsets: [], durationMs: 0, loopCycleMs: 0, hasSourceTimestamps: false };
  }

  const parsedRaw: Array<number | null> = rows.map((row) => {
    const direct = lookupPath(row, timestampColumn);
    const rawVal = direct !== undefined ? direct : row["timestamp"];
    const effectiveFormat: TimestampFormat =
      direct === undefined && row["timestamp"] !== undefined ? "epoch_ms" : timestampFormat;
    return parseTimestampMs(rawVal, effectiveFormat, 0);
  });

  const firstValid = parsedRaw.find((val): val is number => val !== null);
  if (firstValid === undefined) {
    const offsets = rows.map((_, i) => i * fallbackStepMs);
    const durationMs = offsets[offsets.length - 1] ?? 0;
    return {
      offsets,
      durationMs,
      loopCycleMs: durationMs + fallbackStepMs,
      hasSourceTimestamps: false,
    };
  }

  const offsets: number[] = new Array<number>(rows.length);
  let prevOffset = 0;
  let positiveDeltaSum = 0;
  let positiveDeltaCount = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const raw = parsedRaw[i];
    if (i === 0) {
      offsets[0] = 0;
      prevOffset = 0;
      continue;
    }
    if (raw === null || raw === undefined) {
      offsets[i] = prevOffset;
      continue;
    }
    const relative = raw - firstValid;
    const monotonic = Math.max(prevOffset, relative);
    const delta = monotonic - prevOffset;
    if (delta > 0) {
      positiveDeltaSum += delta;
      positiveDeltaCount += 1;
    }
    offsets[i] = monotonic;
    prevOffset = monotonic;
  }

  const durationMs = offsets[offsets.length - 1] ?? 0;
  const avgStepMs =
    positiveDeltaCount > 0 ? Math.round(positiveDeltaSum / positiveDeltaCount) : fallbackStepMs;
  const tailStepMs = Math.min(MAX_TAIL_STEP_MS, Math.max(MIN_TAIL_STEP_MS, avgStepMs));

  return {
    offsets,
    durationMs,
    loopCycleMs: durationMs + tailStepMs,
    hasSourceTimestamps: true,
  };
}

/**
 * Binary-searches a non-decreasing offset timeline for the latest frame index
 * whose timestamp offset is <= elapsedMs. Handles duplicate timestamps by
 * advancing to the latest frame at that timestamp and handles irregular intervals
 * in O(log n) time.
 */
export function findFrameIndexAtElapsed(offsets: readonly number[], elapsedMs: number): number {
  const len = offsets.length;
  if (len <= 1) return 0;
  if (elapsedMs <= 0) {
    let idx = 0;
    while (idx + 1 < len && (offsets[idx + 1] ?? 0) <= 0) {
      idx += 1;
    }
    return idx;
  }
  let lo = 0;
  let hi = len - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if ((offsets[mid] ?? 0) <= elapsedMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/**
 * Advances the monotonic playback clock by `dtWallMs * rate` and resolves the
 * active frame index without drifting on irregular intervals or frame drops.
 */
export function advancePlaybackClock(
  timeline: RecordingTimeline,
  currentElapsedMs: number,
  dtWallMs: number,
  rate: number,
  loop: boolean,
): PlaybackAdvanceResult {
  if (timeline.offsets.length === 0) {
    return { elapsedMs: 0, frameIndex: 0, wrapped: false, finished: true };
  }

  const safeDt = Math.max(0, dtWallMs);
  const safeRate = Math.max(0.25, rate);
  let nextElapsed = currentElapsedMs + safeDt * safeRate;
  let wrapped = false;
  let finished = false;

  if (loop) {
    if (timeline.loopCycleMs > 0 && nextElapsed >= timeline.loopCycleMs) {
      nextElapsed = nextElapsed % timeline.loopCycleMs;
      wrapped = true;
    }
  } else if (nextElapsed >= timeline.durationMs) {
    nextElapsed = timeline.durationMs;
    finished = true;
  }

  const clampedForLookup = Math.min(nextElapsed, timeline.durationMs);
  const frameIndex = findFrameIndexAtElapsed(timeline.offsets, clampedForLookup);

  return {
    elapsedMs: clampedForLookup,
    frameIndex,
    wrapped,
    finished,
  };
}

/** Formats milliseconds as mm:ss.t (e.g. 01:26.1). */
export function formatPlaybackTime(ms: number): string {
  const clamped = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalTenths = Math.floor(clamped / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths}`;
}