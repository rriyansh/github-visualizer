const DAY = 86_400_000;
const amount = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const filesByName = new Intl.Collator('en', {numeric: true, sensitivity: 'variant'});

// Each file counts once per commit, even when there are no text lines to count.
export function summarizeChurn(commits, {days = 0} = {}) {
  const latest = days ? commits.reduce((end, commit) => {
    const time = Date.parse(commit.date);
    return Number.isFinite(time) ? Math.max(end, time) : end;
  }, -Infinity) : -Infinity;
  const start = Number.isFinite(latest) ? (Math.floor(latest / DAY) - days + 1) * DAY : -Infinity;
  const seen = new Set(), byPath = new Map();
  let commitCount = 0;
  commits.forEach((commit, index) => {
    if (days && (!Number.isFinite(latest) || !(Date.parse(commit.date) >= start))) return;
    if (commit.sha && seen.has(commit.sha)) return;
    if (commit.sha) seen.add(commit.sha);
    commitCount++;
    const touched = new Set();
    for (const change of commit.changes ?? []) {
      const path = change?.path;
      if (!path || typeof path !== 'string' || touched.has(path)) continue;
      touched.add(path);
      const file = byPath.get(path) ?? {path, touches: 0, added: 0, deleted: 0, binary: 0, previewIndex: -1};
      file.touches++;
      if (change.binary) file.binary++;
      else {
        file.added += amount(change.added);
        file.deleted += amount(change.deleted);
      }
      if (change.status !== 'D') file.previewIndex = index;
      else if (file.previewIndex < 0 && index > 0) file.previewIndex = index - 1;
      byPath.set(path, file);
    }
  });
  const rows = [...byPath.values()].sort((a, b) => b.touches - a.touches ||
    (b.added + b.deleted) - (a.added + a.deleted) ||
    filesByName.compare(a.path, b.path) || (a.path < b.path ? -1 : 1));
  return {commitCount, rows};
}
