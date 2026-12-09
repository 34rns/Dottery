import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { PlaybackQueue, type WatchPlaybackInput } from "./playbackQueue.js";

export {
  type WatchActivity,
  type WatchCursor,
  type WatchSpeed,
  watchRates,
} from "./playbackQueue.js";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export function usePrefersReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== "undefined" && window.matchMedia(reducedMotionQuery).matches,
  );

  useLayoutEffect(() => {
    const media = window.matchMedia(reducedMotionQuery);
    const update = () => setReducedMotion(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  return reducedMotion;
}

export function useWatchPlayback(input: WatchPlaybackInput, preferReducedMotion = false) {
  const [queue] = useState(() => new PlaybackQueue());
  const [view, setView] = useState(() => queue.getSnapshot());
  const clock = useRef<{ request: number } | null>(null);
  const reducedMotion = usePrefersReducedMotion();

  const stopClock = useCallback(() => {
    const run = clock.current;
    clock.current = null;
    if (run) window.cancelAnimationFrame(run.request);
  }, []);
  const present = useCallback(
    (next: ReturnType<PlaybackQueue["getSnapshot"]>) => {
      setView(next);
      if (!next.active || next.paused) {
        stopClock();
        return;
      }
      if (clock.current) return;
      // Keep clock ownership independent of whether React commits an idle render between jobs.
      const run = { request: 0 };
      let lastTime = window.performance.now();
      clock.current = run;
      function tick(time: number) {
        if (clock.current !== run) return;
        const view = queue.advance(Math.max(0, time - lastTime));
        lastTime = Math.max(lastTime, time);
        if (view.active && !view.paused) run.request = window.requestAnimationFrame(tick);
        else clock.current = null;
        setView(view);
      }
      run.request = window.requestAnimationFrame(tick);
    },
    [queue, stopClock],
  );
  useLayoutEffect(() => stopClock, [stopClock]);

  const { spriteId, frameIndex, revision, image, ready, origin, hint, speed, pixelsPerSecond } =
    input;
  useLayoutEffect(() => {
    // Reconcile a manual edit or target switch before the next browser paint.
    present(
      queue.update(
        { spriteId, frameIndex, revision, image, ready, origin, hint, speed, pixelsPerSecond },
        reducedMotion || preferReducedMotion,
      ),
    );
  }, [
    present,
    queue,
    spriteId,
    frameIndex,
    revision,
    image,
    ready,
    origin,
    hint,
    speed,
    pixelsPerSecond,
    reducedMotion,
    preferReducedMotion,
  ]);

  const togglePause = useCallback(() => present(queue.togglePause()), [present, queue]);
  const step = useCallback(() => present(queue.step()), [present, queue]);
  const skip = useCallback(() => present(queue.skip()), [present, queue]);
  const jump = useCallback(
    (targetRevision: number) => present(queue.jump(targetRevision)),
    [present, queue],
  );
  const moment = useCallback((revision: number) => queue.moment(revision), [queue]);

  return { ...view, togglePause, step, skip, jump, moment };
}
