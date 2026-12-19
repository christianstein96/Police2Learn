export function createSessionClock(minutes: number, now: () => number) {
  const end = now() + minutes * 60_000;
  return {
    remainingMs: () => Math.max(0, end - now()),
    expired: () => now() >= end,
  };
}
