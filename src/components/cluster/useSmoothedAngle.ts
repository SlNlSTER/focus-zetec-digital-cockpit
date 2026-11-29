import { useEffect, useRef, useState } from "react";

const CONVERGE_EPSILON_DEG = 0.05;
const DEFAULT_TAU_SEC = 0.09;

/**
 * Smoothly damps an SVG gauge needle angle toward `targetAngle` using a single
 * continuous requestAnimationFrame loop. Updates to `targetAngle` never restart
 * or cancel an in-flight animation, and the loop stops once converged.
 */
export function useSmoothedAngle(
  targetAngle: number,
  immediate = false,
  tauSec = DEFAULT_TAU_SEC,
): number {
  const [angle, setAngle] = useState(targetAngle);
  const currentRef = useRef(targetAngle);
  const targetRef = useRef(targetAngle);
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number | null>(null);

  targetRef.current = targetAngle;

  useEffect(() => {
    if (immediate) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastTimeRef.current = null;
      currentRef.current = targetAngle;
      setAngle(targetAngle);
      return;
    }

    if (Math.abs(targetRef.current - currentRef.current) <= CONVERGE_EPSILON_DEG) {
      if (currentRef.current !== targetRef.current) {
        currentRef.current = targetRef.current;
        setAngle(targetRef.current);
      }
      return;
    }

    if (rafRef.current !== null) {
      return;
    }

    lastTimeRef.current = null;

    const step = (now: number) => {
      const prev = lastTimeRef.current ?? now;
      lastTimeRef.current = now;
      const dtSec = Math.min(0.1, Math.max(0.001, (now - prev) / 1000));
      const diff = targetRef.current - currentRef.current;

      if (Math.abs(diff) <= CONVERGE_EPSILON_DEG) {
        currentRef.current = targetRef.current;
        rafRef.current = null;
        lastTimeRef.current = null;
        setAngle(targetRef.current);
        return;
      }

      const alpha = 1 - Math.exp(-dtSec / tauSec);
      currentRef.current += diff * alpha;
      setAngle(currentRef.current);
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
  }, [targetAngle, immediate, tauSec]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return immediate ? targetAngle : angle;
}