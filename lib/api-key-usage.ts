const TOUCH_INTERVAL_MS = 15 * 60 * 1000;

export function shouldTouchApiKey(
  lastUsedAt: Date | null | undefined,
  now = new Date(),
) {
  return (
    !lastUsedAt || now.getTime() - lastUsedAt.getTime() >= TOUCH_INTERVAL_MS
  );
}
