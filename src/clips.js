export function findClips(videos, query) {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const matches = [];
  for (const video of videos) {
    for (const segment of video.transcript || []) {
      const text = segment.text.toLocaleLowerCase();
      if (!terms.every(term => text.includes(term))) continue;
      const start = Math.max(0, segment.start - 4);
      const end = Math.max(start + 12, segment.end + 4);
      matches.push({ video, segment, start, end: Math.min(end, start + 45) });
    }
  }
  return matches;
}
