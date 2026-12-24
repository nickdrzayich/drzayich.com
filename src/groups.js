export function dvdPart(video) {
  const title = video.title || '';
  const dvd = /^DVD #(\d+)\b/i.exec(video.description || '')?.[1]
    || /^DVD #(\d+) — Part \d+$/i.exec(title)?.[1];
  if (!dvd) return null;
  const part = /(?: — Part | \()(\d+)\)?$/i.exec(title)?.[1];
  return { dvd, part: part ? Number(part) : 1 };
}

export function groupLibraryVideos(videos) {
  const groups = new Map();
  for (const video of videos) {
    const part = dvdPart(video);
    const key = part ? `dvd:${part.dvd}` : `video:${video.id}`;
    if (!groups.has(key)) groups.set(key, { title: video.title, videos: [] });
    groups.get(key).videos.push(video);
  }
  for (const group of groups.values()) {
    if (group.videos.length > 1) {
      group.videos.sort((a, b) => dvdPart(a).part - dvdPart(b).part || new Date(a.created_at) - new Date(b.created_at));
      group.title = group.videos[0].title.replace(/(?: — Part \d+| \(\d+\))$/, '');
    }
  }
  return [...groups.values()];
}
