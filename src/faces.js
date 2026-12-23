export function parseReviewedFaces(content) {
  const payload = JSON.parse(content);
  if (payload?.kind !== 'reviewed_face_matches' || !Array.isArray(payload.segments) || !payload.segments.length) {
    throw new Error('Choose an approved face matches JSON from the local review page.');
  }
  if (payload.segments.length > 5000) throw new Error('Face index has too many matches.');
  return payload.segments.map(segment => {
    const { start, end } = segment;
    const name = typeof segment.name === 'string' ? segment.name.trim() : '';
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start ||
        !/^[\p{L}][\p{L} .'-]{0,79}$/u.test(name)) {
      throw new Error('Face index has an invalid name or timestamp.');
    }
    return { start, end, text: `${name} appears on screen`, source: 'face' };
  });
}

export function mergeVisualSegments(existing, scenes, faces) {
  let result = [...(existing || [])];
  if (scenes) result = [...result.filter(segment => segment.source === 'face'), ...scenes];
  if (faces) result = [...result.filter(segment => segment.source !== 'face'), ...faces];
  return result.sort((a, b) => a.start - b.start || a.end - b.end);
}
