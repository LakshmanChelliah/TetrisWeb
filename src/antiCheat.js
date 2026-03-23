function fnv1a(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function createRunRecorder(mode, dailyKey) {
  const events = [];
  const startedAt = Date.now();
  let chain = fnv1a(`${mode}:${dailyKey ?? "none"}:${startedAt}`);
  let runToken = null;

  return {
    setRunToken(token) {
      runToken = token;
      if (token?.token) {
        chain = fnv1a(`${chain}|token:${token.token}`);
      }
    },
    recordAction(type, payload = {}) {
      const event = {
        t: Date.now() - startedAt,
        type,
        payload
      };
      events.push(event);
      chain = fnv1a(`${chain}|${JSON.stringify(event)}`);
    },
    finalize(summary) {
      const finishedAt = Date.now();
      const eventCount = events.length;
      return {
        mode,
        dailyKey,
        startedAt,
        finishedAt,
        durationMs: finishedAt - startedAt,
        eventCount,
        replayHash: chain,
        summary,
        runToken
      };
    }
  };
}
