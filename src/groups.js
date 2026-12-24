export function dvdPart(video) {
  const match = /^DVD #(\d+) — Part (\d+)$/.exec(video.title || '');
  return match ? { dvd: match[1], part: Number(match[2]) } : null;
}

export function groupLibraryVideos(videos) {
  const groups = new Map();
  for (const video of videos) {
    const part = dvdPart(video);
    const key = part ? `dvd:${part.dvd}` : `video:${video.id}`;
    if (!groups.has(key)) groups.set(key, { title: part ? `DVD #${part.dvd}` : video.title, videos: [] });
    groups.get(key).videos.push(video);
  }
  for (const group of groups.values()) {
    if (group.videos.length > 1) group.videos.sort((a, b) => dvdPart(a).part - dvdPart(b).part);
  }
  return [...groups.values()];
}
