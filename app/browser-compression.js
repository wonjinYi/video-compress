import {
  BlobSource, BufferTarget, Conversion, EncodedPacketSink, Input, MP4, Mp4OutputFormat, Output, Quality,
} from "./vendor/mediabunny/index.js";
import { getSettings, LIMIT_BYTES, TARGET_BYTES } from "./compression-settings.js";

async function convert(file) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  try {
    const videos = await input.getVideoTracks();
    const audios = await input.getAudioTracks();
    if (videos.length !== 1 || audios.length > 1) return null;

    const [video] = videos;
    const [audio] = audios;
    const duration = await input.computeDuration();
    if (!Number.isFinite(duration) || duration <= 0 || !await new EncodedPacketSink(video).getFirstPacket()) {
      return null;
    }
    if (file.size < LIMIT_BYTES) return { original: true };
    if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return null;

    const sourceChannels = audio ? await audio.getNumberOfChannels() : 0;
    const settings = getSettings(TARGET_BYTES, duration, sourceChannels);
    if (!settings) return null;

    const { videoKbps, audioKbps, audioChannels, longEdge, shortEdge, fps } = settings;
    const width = await video.getDisplayWidth();
    const height = await video.getDisplayHeight();
    const scale = Math.min(1, longEdge / Math.max(width, height), shortEdge / Math.min(width, height));
    const { averagePacketRate } = await video.computePacketStats(100);
    const audioOptions = { codec: "aac" };
    if (audio) {
      const { averageBitrate } = await audio.computePacketStats(100);
      if (sourceChannels !== audioChannels || averageBitrate > audioKbps * 1000) {
        audioOptions.quality = new Quality({ bitrate: audioKbps * 1000 });
        audioOptions.numberOfChannels = audioChannels;
      }
    }

    const target = new BufferTarget();
    const output = new Output({ target, format: new Mp4OutputFormat() });
    const conversion = await Conversion.init({
      input, output, tracks: "primary", tags: {}, showWarnings: false,
      video: {
        codec: "avc", quality: new Quality({ bitrate: videoKbps * 1000, bitrateMode: "constant" }),
        width: Math.max(2, Math.floor(width * scale / 2) * 2),
        height: Math.max(2, Math.floor(height * scale / 2) * 2),
        fit: "fill",
        frameRate: averagePacketRate > fps * 1.01 ? fps : undefined,
        allowTransformationMetadata: false,
      },
      audio: audioOptions,
    });
    if (!conversion.isValid || !conversion.utilizedTracks.includes(video) ||
        (audio && !conversion.utilizedTracks.includes(audio))) return null;

    let lastProgress = -1;
    conversion.onProgress = (fraction) => {
      const progress = Math.floor(fraction * 100) / 100;
      if (progress > lastProgress) {
        lastProgress = progress;
        self.postMessage({ progress });
      }
    };
    await conversion.execute();
    const buffer = target.buffer;
    if (!buffer?.byteLength || buffer.byteLength >= LIMIT_BYTES) return null;

    const blob = new Blob([buffer], { type: "video/mp4" });
    const result = new Input({ source: new BlobSource(blob), formats: [MP4] });
    try {
      const resultVideo = await result.getPrimaryVideoTrack();
      const resultAudio = await result.getPrimaryAudioTrack();
      if (!resultVideo || !await new EncodedPacketSink(resultVideo).getFirstPacket() ||
          await resultVideo.computeDuration() < await video.computeDuration() - 1) return null;
      if (audio && (!resultAudio || await resultAudio.computeDuration() < await audio.computeDuration() - 1)) return null;
      if (await result.computeDuration() < duration - 1) return null;
    } finally {
      result.dispose();
    }
    return { blob, original: false };
  } finally {
    input.dispose();
  }
}

self.onmessage = async ({ data: file }) => {
  const result = await convert(file).catch(() => null);
  self.postMessage({ result });
};
