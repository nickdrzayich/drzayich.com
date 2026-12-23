export function findClips(videos, query) {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const years = terms.filter(term => /^(?:19|20)\d{2}$/.test(term));
  const momentTerms = terms.filter(term => !years.includes(term));
  if (!momentTerms.length) return [];
  const matches = [];
  for (const video of videos) {
    const videoYears = [...new Set([video.recorded_on?.slice(0, 4), ...(video.title?.match(/\b(?:19|20)\d{2}\b/g) || [])].filter(Boolean))];
    const knownYear = videoYears.length === 1 ? videoYears[0] : null;
    for (const [source, segments] of [['speech', video.transcript || []], ['scene', video.visual_segments || []]]) {
      for (const segment of segments) {
        const text = segment.text.toLocaleLowerCase();
        if (!momentTerms.every(term => text.includes(term)) || !years.every(year => text.includes(year) || knownYear === year)) continue;
        const start = Math.max(0, segment.start - (source === 'speech' ? 4 : 0));
        const end = Math.max(start + 12, segment.end + (source === 'speech' ? 4 : 0));
        matches.push({ video, segment, source: source === 'scene' && segment.source === 'face' ? 'face' : source, start, end: Math.min(end, start + 45) });
      }
    }
  }
  return matches;
}
