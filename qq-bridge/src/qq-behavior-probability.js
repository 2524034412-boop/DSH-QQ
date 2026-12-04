// Only settled turns contribute evidence. Rebuilding a prompt never records a trial.
const MINUTE = 60_000;
const DAY = 86_400_000;

export function conversationEvidence(rows, privateChat, now = Date.now()) {
  let positive = 0;
  let quiet = 0;
  let pending = 0;
  let canObserveSilence = false;
  function settle(answered) {
    const weight = 2 ** (-(now - pending) / (3 * DAY));
    if (answered) positive += weight;
    else if (canObserveSilence) quiet += weight;
    pending = 0;
  }
  for (const row of rows || []) {
    const at = Number(row?.time ?? row?.at);
    if (!(at > 0 && at <= now && now - at <= 14 * DAY) || row.bot) continue;
    if (pending && at - pending > 15 * MINUTE) settle(false);
    if (row.isSelf) {
      // Several consecutive bubbles are one opportunity to answer.
      if (!pending) {
        pending = at;
        canObserveSilence = privateChat || !row.attributionUnknown;
      }
    } else if (pending && at >= pending && (privateChat || row.atSelf || row.quoteTargetIsSelf)) {
      settle(true);
    }
  }
  if (pending && now - pending > 15 * MINUTE) settle(false);
  // Group silence is weak evidence: unquoted replies often have ambiguous targets.
  const negative = quiet * (privateChat ? 1 : 0.35);
  return (positive - negative) / (4 + positive + negative);
}

export function participationChance(base, evidence) {
  const p = Math.max(0, Math.min(1, Number(base) || 0));
  const multiplier = Math.exp(1.2 * Math.max(-1, Math.min(1, Number(evidence) || 0)));
  return p * multiplier / (1 - p + p * multiplier);
}

export function priorDayWeight(previousDay, day) {
  const gap = (Date.parse(day) - Date.parse(previousDay)) / DAY;
  return Number.isInteger(gap) && gap >= 1 ? 0.45 ** gap : 0;
}

export function continueTrait(fresh, previous, weight) {
  if (!Number.isFinite(previous)) return fresh;
  return Math.round(100 * (fresh + weight * (previous - fresh))) / 100;
}
