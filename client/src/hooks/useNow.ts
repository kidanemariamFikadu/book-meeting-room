import { useEffect, useState } from 'react'

/**
 * The current time in milliseconds, refreshed on an interval.
 *
 * For things that are true "right now" and must go stale visibly: a room that
 * was free a minute ago and is not any more. Thirty seconds keeps the minute
 * shown on the screen from lagging the real one by more than half a minute.
 */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}
