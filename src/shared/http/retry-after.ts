export function parseRetryAfterMs(
  header: string | null,
  nowMs: number = Date.now(),
): number | null {
  if (header === null) {
    return null;
  }

  const value = header.trim();

  if (/^\d+$/u.test(value)) {
    const seconds = Number(value);

    if (!Number.isSafeInteger(seconds) || seconds > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
      return null;
    }

    return seconds * 1000;
  }

  const dateMs = Date.parse(value);

  if (!Number.isFinite(dateMs) || new Date(dateMs).toUTCString() !== value) {
    return null;
  }

  return Math.max(0, dateMs - nowMs);
}
