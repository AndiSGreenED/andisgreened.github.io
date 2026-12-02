export function observationArchiveFreshness(history, nowMs, maxAgeMs) {
  const timestamps = Array.isArray(history?.observations)
    ? history.observations.map(row => Date.parse(row?.timestamp)).filter(Number.isFinite)
    : [];
  if (!timestamps.length)
    return { latestObservationAt: null, ageMinutes: null, fresh: false };

  const latest = Math.max(...timestamps);
  const ageMs = nowMs - latest;
  return {
    latestObservationAt: new Date(latest).toISOString(),
    ageMinutes: Math.floor(ageMs / 60000),
    fresh: ageMs >= 0 && ageMs <= maxAgeMs
  };
}

export function reportObservationFreshness(source, freshness, warn = console.warn) {
  if (freshness.fresh) return;
  if (freshness.latestObservationAt === null) {
    warn(`[Observations] ${source}: no usable measurements in the archive.`);
    return;
  }
  const age = freshness.ageMinutes < 0
    ? "timestamp is in the future"
    : `latest measurement is ${freshness.ageMinutes} minutes old`;
  warn(`[Observations] ${source}: stale data; ${age}.`);
}
