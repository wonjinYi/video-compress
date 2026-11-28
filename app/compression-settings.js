export const LIMIT_BYTES = 20_000_000;
export const TARGET_BYTES = 19_400_000;

const profiles = [
  { minKbps: 1700, longEdge: 1920, shortEdge: 1080, fps: 60 },
  { minKbps: 750, longEdge: 1280, shortEdge: 720, fps: 30 },
  { minKbps: 360, longEdge: 960, shortEdge: 540, fps: 30 },
  { minKbps: 160, longEdge: 640, shortEdge: 360, fps: 24 },
  { minKbps: 65, longEdge: 426, shortEdge: 240, fps: 16 },
  { minKbps: 26, longEdge: 256, shortEdge: 144, fps: 10 },
  { minKbps: 0, longEdge: 192, shortEdge: 108, fps: 6 },
];

export function getSettings(targetBytes, duration, sourceAudioChannels) {
  const totalKbps = Math.floor(targetBytes * 8 / duration / 1000);
  const audioKbps = sourceAudioChannels ? Math.max(8, Math.min(128, Math.floor(totalKbps * 0.23))) : 0;
  const videoKbps = Math.floor(totalKbps * 0.95) - audioKbps - 2;
  if (videoKbps < 8) return null;

  const audioChannels = audioKbps >= 56 && sourceAudioChannels > 1 ? 2 : 1;
  return { videoKbps, audioKbps, audioChannels, ...profiles.find(({ minKbps }) => videoKbps >= minKbps) };
}
