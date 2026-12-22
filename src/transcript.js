function seconds(value) {
  const match = value.trim().match(/^(?:(\d+):)?(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) throw new Error('Invalid transcript timestamp.');
  const [, hours, minutes, secs, millis] = match;
  if ((hours && Number(minutes) > 59) || Number(secs) > 59) throw new Error('Invalid transcript timestamp.');
  return Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(secs) + Number(millis) / 1000;
}

export function parseTranscript(content, filename = '') {
  let segments;
  if (/\.json$/i.test(filename) || /^[\s\uFEFF]*[\[{]/.test(content)) {
    const parsed = JSON.parse(content);
    segments = Array.isArray(parsed) ? parsed : parsed?.segments;
  } else {
    segments = [];
    for (const block of content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
      const lines = block.trim().split('\n');
      const index = lines.findIndex(line => line.includes('-->'));
      if (index < 0) continue;
      const timing = lines[index].match(/^(\S+)\s+-->\s+(\S+)/);
      if (!timing) throw new Error('Invalid subtitle timing line.');
      segments.push({ start: seconds(timing[1]), end: seconds(timing[2]), text: lines.slice(index + 1).join(' ').trim() });
    }
  }
  if (!Array.isArray(segments) || !segments.length || segments.some(s => !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end < s.start || typeof s.text !== 'string' || !s.text.trim())) {
    throw new Error('Transcript must contain timestamped text segments.');
  }
  return segments.map(s => ({ start: s.start, end: s.end, text: s.text.trim() }));
}
