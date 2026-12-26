import { useEffect, useRef, useState } from 'react';

export function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  const [match, setMatch] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

export function useViewportSize(): { w: number; h: number } {
  const get = () => ({ w: typeof window !== 'undefined' ? window.innerWidth : 1024, h: typeof window !== 'undefined' ? window.innerHeight : 768 });
  const [size, setSize] = useState(get);
  useEffect(() => {
    const on = () => setSize((s) => {
      const n = get();
      return n.w === s.w && n.h === s.h ? s : n;
    });
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
    };
  }, []);
  return size;
}

/** the longest pause between two redraws, however slow the device */
const MAX_PAUSE_MS = 250;

/**
 * The latest value, taken over at a pace the device can keep: after each change that was
 * costly to draw, the next waits about as long as that one took. Unlike useDeferredValue,
 * which can put the redraw off until a drag ends, this keeps the drawing moving with it.
 */
export function usePacedValue<T>(value: T): T {
  const [held, setHeld] = useState(value);
  const latest = useRef(value);
  latest.current = value;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const started = useRef(0);
  const nextAt = useRef(0);
  useEffect(() => {
    const now = performance.now();
    if (started.current) nextAt.current = now + Math.min(MAX_PAUSE_MS, now - started.current);
    started.current = 0;
  }, [held]);
  useEffect(() => {
    if (Object.is(held, value) || timer.current) return;
    const take = () => {
      timer.current = null;
      started.current = performance.now();
      setHeld(() => latest.current);
    };
    const wait = nextAt.current - performance.now();
    if (wait <= 0) take();
    else timer.current = setTimeout(take, wait);
  }, [value, held]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );
  return held;
}

/** Element height, kept up to date with a ResizeObserver. */
export function useElementHeight(el: HTMLElement | null): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    if (!el) return;
    const measure = () => setH(el.getBoundingClientRect().height);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return h;
}

/** Height of the on-screen keyboard (0 when it is hidden). */
export function useKeyboardInset(active: boolean): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !vv) {
      setH(0);
      return;
    }
    const on = () => {
      const gap = window.innerHeight - vv.height - vv.offsetTop;
      setH(gap > 80 ? Math.round(gap) : 0);
    };
    on();
    vv.addEventListener('resize', on);
    vv.addEventListener('scroll', on);
    return () => {
      vv.removeEventListener('resize', on);
      vv.removeEventListener('scroll', on);
    };
  }, [active]);
  return h;
}
