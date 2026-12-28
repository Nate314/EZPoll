// Allows `max` calls per key in each window, enough to blunt floods. It is in memory, so a restart forgets it.
export function createRateLimit(max: number, windowMs: number): (key?: string) => boolean {
  const windows = new Map<string, { start: number; count: number }>();
  return (key = '') => {
    const now = Date.now();
    const current = windows.get(key);
    if (current && now - current.start < windowMs) {
      current.count += 1;
      return current.count <= max;
    }
    // A new window is a good moment to drop the finished ones, so the map cannot grow without bound
    for (const [other, { start }] of windows) if (now - start >= windowMs) windows.delete(other);
    windows.set(key, { start: now, count: 1 });
    return true;
  };
}
