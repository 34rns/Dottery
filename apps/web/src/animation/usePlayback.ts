import { useCallback, useEffect, useRef, useState } from "react";
import { createPlayback } from "./playback.js";
import type { PlaybackOptions } from "./types.js";

type Run = {
  request: number;
  host: Window;
  startedAt: number;
  clock: ReturnType<typeof createPlayback>;
  frameIndex: number;
};

export function usePlayback(options: PlaybackOptions) {
  const latest = useRef(options);
  latest.current = options;
  const run = useRef<Run | null>(null);
  const [playing, setPlaying] = useState(false);
  const cancel = useCallback(() => {
    const active = run.current;
    run.current = null;
    if (active) active.host.cancelAnimationFrame(active.request);
  }, []);
  const pause = useCallback(() => {
    cancel();
    setPlaying(false);
  }, [cancel]);

  const { sprite, revision, tagName, loop, speed } = options;
  useEffect(() => {
    void [sprite, revision, tagName, loop, speed];
    pause();
    const hidden = () => {
      if (document.hidden) pause();
    };
    window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      cancel();
      window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [sprite, revision, tagName, loop, speed, pause, cancel]);

  const play = useCallback(() => {
    if (run.current) return;
    try {
      if (document.hidden) throw new Error("Return to this window before playing.");
      const clock = createPlayback(latest.current);
      const active: Run = {
        request: 0,
        host: window,
        startedAt: window.performance.now(),
        clock,
        frameIndex: clock.frameIndex,
      };
      run.current = active;
      if (active.frameIndex !== latest.current.frameIndex)
        latest.current.onFrame(active.frameIndex);
      if (run.current !== active) return;
      setPlaying(true);
      const tick = (timestamp: number) => {
        if (run.current !== active) return;
        try {
          const state = active.clock.at(Math.max(0, timestamp - active.startedAt));
          if (state.frameIndex !== active.frameIndex) {
            active.frameIndex = state.frameIndex;
            latest.current.onFrame(state.frameIndex);
          }
          if (state.finished) pause();
          else if (run.current === active) active.request = active.host.requestAnimationFrame(tick);
        } catch (cause) {
          pause();
          latest.current.onError(
            cause instanceof Error ? cause.message : "Could not play this animation.",
          );
        }
      };
      active.request = active.host.requestAnimationFrame(tick);
    } catch (cause) {
      pause();
      latest.current.onError(cause instanceof Error ? cause.message : "Could not start playback.");
    }
  }, [pause]);
  const toggle = useCallback(() => {
    if (run.current) pause();
    else play();
  }, [pause, play]);
  return { playing, toggle, play, pause };
}
