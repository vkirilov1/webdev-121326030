'use strict';

// A fixed-window counter per key, in memory. Used to stop password guessing (R2) and to keep one
// user from using up the model quota (R4). The counts live in this process: they reset when the
// app restarts and are not shared between instances, which is enough for one Render instance.
function createRateLimiter({ limit, windowMs, now = () => Date.now() }) {
  const entries = new Map(); // key -> { count, resetAt }

  // The key's entry while its window is still open; an expired one is dropped.
  function current(key) {
    const entry = entries.get(key);
    if (entry && entry.resetAt <= now()) {
      entries.delete(key);
      return null;
    }
    return entry || null;
  }

  return {
    isBlocked(key) {
      const entry = current(key);
      return Boolean(entry) && entry.count >= limit;
    },
    record(key) {
      const entry = current(key);
      if (entry) entry.count += 1;
      else entries.set(key, { count: 1, resetAt: now() + windowMs });
    },
    retryAfterSeconds(key) {
      const entry = current(key);
      return entry ? Math.ceil((entry.resetAt - now()) / 1000) : 0;
    },
    clear(key) {
      entries.delete(key);
    },
  };
}

module.exports = { createRateLimiter };
