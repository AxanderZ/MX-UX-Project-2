// How old the last position is. Positions carry Google's time, and a visitor's clock can be
// minutes off, so two updates that arrive as far apart as they were sent reveal the difference.
export function createFreshness() {
  let last = null; // { sent, got }
  let skew = 0;    // this device's clock minus Google's

  return {
    note(sent, got) {
      if (last && sent === last.sent) return;
      const lag = got - sent;
      if (last && sent > last.sent && sent - last.sent < 30000 && Math.abs((got - last.got) - (sent - last.sent)) < 4000) skew = lag;
      else if (lag < skew) skew = lag; // nothing arrives before it was sent
      last = { sent, got };
    },
    age: (now) => (last ? Math.max(0, now - last.sent - skew) : Infinity),
  };
}
