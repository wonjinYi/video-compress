import { FFmpeg } from "./vendor/ffmpeg/index.js";

export const LIMIT_BYTES = 20_000_000;
const TARGET_BYTES = 19_400_000;
const INPUT_PATH = "/input/source.mp4";
const OUTPUT_PATH = "/result.mp4";
const PROBE_PATH = "/probe.json";
const MAX_ATTEMPTS = 4;

// Each profile caps the long edge, short edge, and frame rate for its bitrate.
const profiles = [
  { minKbps: 1700, longEdge: 1920, shortEdge: 1080, fps: 60 },
  { minKbps: 750, longEdge: 1280, shortEdge: 720, fps: 30 },
  { minKbps: 360, longEdge: 960, shortEdge: 540, fps: 30 },
  { minKbps: 160, longEdge: 640, shortEdge: 360, fps: 24 },
  { minKbps: 65, longEdge: 426, shortEdge: 240, fps: 16 },
  { minKbps: 26, longEdge: 256, shortEdge: 144, fps: 10 },
  { minKbps: 0, longEdge: 192, shortEdge: 108, fps: 6 },
];

function progressUpdate(onProgress, label, value) {
  onProgress({ label, value });
}

async function mountInput(ffmpeg, file) {
  await ffmpeg.createDir("/input");
  const mounted = await ffmpeg.mount("WORKERFS", {
    blobs: [{ name: "source.mp4", data: file }],
  }, "/input");

  if (!mounted) {
    await ffmpeg.writeFile(INPUT_PATH, new Uint8Array(await file.arrayBuffer()));
  }
}

async function probeVideo(ffmpeg, path) {
  await ffmpeg.ffprobe([
    "-v", "error", "-show_entries",
    "format=format_name,duration:stream=index,codec_type,channels:stream_disposition=attached_pic",
    "-of", "json",
    "-o", PROBE_PATH, path,
  ]);
  // This WASM build can return -1 after writing a valid ffprobe report.
  const report = await ffmpeg.readFile(PROBE_PATH, "utf8").catch(() => "");
  if (!report) return null;
  await ffmpeg.deleteFile(PROBE_PATH);
  const data = JSON.parse(report);

  const video = data.streams?.find((stream) =>
    stream.codec_type === "video" && !stream.disposition?.attached_pic);
  const audio = data.streams?.find((stream) => stream.codec_type === "audio");
  const duration = Number(data.format?.duration);
  if (!data.format?.format_name?.split(",").includes("mp4") ||
      !video || !Number.isFinite(duration) || duration <= 0) {
    return null;
  }

  return { video, audio, duration };
}

function getSettings(targetBytes, { duration, audio }) {
  const totalKbps = Math.floor(targetBytes * 8 / duration / 1000);
  const audioKbps = audio ? Math.max(8, Math.min(128, Math.floor(totalKbps * 0.23))) : 0;
  const videoKbps = Math.floor(totalKbps * 0.95) - audioKbps - 2;
  if (videoKbps < 8) return null;
  return { videoKbps, audioKbps, ...profiles.find(({ minKbps }) => videoKbps >= minKbps) };
}

function encodingArgs({ video, audio }, { videoKbps, audioKbps, longEdge, shortEdge, fps }) {
  const width = `max(2,min(iw,if(gte(iw,ih),${longEdge},${shortEdge})))`;
  const height = `max(2,min(ih,if(gte(iw,ih),${shortEdge},${longEdge})))`;
  const scale = `scale=w='${width}':h='${height}':force_original_aspect_ratio=decrease:force_divisible_by=2`;
  const audioArgs = audio ? [
    "-map", `0:${audio.index}`, "-c:a", "aac", "-b:a", `${audioKbps}k`,
    "-ac", audioKbps >= 56 && audio.channels > 1 ? "2" : "1",
  ] : ["-an"];

  return [
    "-i", INPUT_PATH,
    "-map", `0:${video.index}`, "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", scale, "-fpsmax", String(fps),
    "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
    "-b:v", `${videoKbps}k`, "-maxrate", `${Math.ceil(videoKbps * 1.2)}k`,
    "-bufsize", `${videoKbps * 2}k`,
    ...audioArgs, "-movflags", "+faststart", OUTPUT_PATH,
  ];
}

export async function compressVideo(file, { onProgress, signal }) {
  signal.throwIfAborted();
  const ffmpeg = new FFmpeg();
  const terminate = () => ffmpeg.terminate();
  signal.addEventListener("abort", terminate, { once: true });

  try {
    progressUpdate(onProgress, "압축 엔진 불러오는 중", 4);
    await ffmpeg.load({
      coreURL: new URL("./vendor/core/ffmpeg-core.js", import.meta.url).href,
      wasmURL: new URL("./vendor/core/ffmpeg-core.wasm", import.meta.url).href,
    });
    progressUpdate(onProgress, "동영상 확인 중", 9);
    await mountInput(ffmpeg, file);
    const source = await probeVideo(ffmpeg, INPUT_PATH);
    if (!source) throw new Error("재생할 수 있는 MP4 동영상인지 확인해 주세요.");

    if (file.size < LIMIT_BYTES) {
      progressUpdate(onProgress, "완료", 100);
      return { blob: file, original: true };
    }

    let budget = TARGET_BYTES;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const settings = getSettings(budget, source);
      if (!settings) break;

      const label = attempt ? `용량을 더 줄이는 중 (${attempt + 1}/${MAX_ATTEMPTS})` : "동영상 압축 중";
      const start = attempt ? 82 + (attempt - 1) * 4 : 12;
      const end = attempt ? start + 4 : 82;
      let lastValue = start;
      const reportProgress = ({ time }) => {
        const fraction = Math.max(0, Math.min(1, time / 1_000_000 / source.duration));
        const value = Math.round(start + (end - start) * fraction);
        if (value > lastValue) {
          lastValue = value;
          progressUpdate(onProgress, label, value);
        }
      };

      progressUpdate(onProgress, label, start);
      ffmpeg.on("progress", reportProgress);
      let status;
      try {
        status = await ffmpeg.exec(encodingArgs(source, settings));
      } finally {
        ffmpeg.off("progress", reportProgress);
      }
      if (status !== 0) throw new Error("이 동영상을 압축하지 못했어요. 다른 MP4 파일로 다시 시도해 주세요.");

      const data = await ffmpeg.readFile(OUTPUT_PATH);
      if (data.byteLength > 0 && data.byteLength < LIMIT_BYTES) {
        progressUpdate(onProgress, "결과 파일 확인 중", 97);
        const output = await probeVideo(ffmpeg, OUTPUT_PATH);
        if (!output || (source.audio && !output.audio) || output.duration < source.duration - 1) {
          throw new Error("원본의 재생 길이와 오디오를 유지한 결과를 만들지 못했어요.");
        }
        progressUpdate(onProgress, "완료", 100);
        return { blob: new Blob([data], { type: "video/mp4" }), original: false };
      }

      await ffmpeg.deleteFile(OUTPUT_PATH);
      if (!data.byteLength) break;
      budget = Math.floor(budget * Math.min(0.85, TARGET_BYTES / data.byteLength));
    }
    throw new Error("이 영상은 20MB 미만으로 줄이기 어려워요. 더 짧은 MP4 파일을 선택해 주세요.");
  } finally {
    signal.removeEventListener("abort", terminate);
    terminate();
  }
}
