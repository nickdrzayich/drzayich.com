export function findClips(videos, query) {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const matches = [];
  for (const video of videos) {
    for (const [source, segments] of [['speech', video.transcript || []], ['scene', video.visual_segments || []]]) {
      for (const segment of segments) {
        const text = segment.text.toLocaleLowerCase();
        if (!terms.every(term => text.includes(term))) continue;
        const start = Math.max(0, segment.start - (source === 'speech' ? 4 : 0));
        const end = Math.max(start + 12, segment.end + (source === 'speech' ? 4 : 0));
        matches.push({ video, segment, source: source === 'scene' && segment.source === 'face' ? 'face' : source, start, end: Math.min(end, start + 45) });
      }
    }
  }
  return matches;
}
