import { getSettings, LIMIT_BYTES, TARGET_BYTES } from "./compression-settings.js";

export { LIMIT_BYTES };
const INPUT_PATH = "/input/source.mp4";
const OUTPUT_PATH = "/result.mp4";
const PROBE_PATH = "/probe.json";
const MAX_ATTEMPTS = 4;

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

function encodingArgs({ video, audio }, { videoKbps, audioKbps, audioChannels, longEdge, shortEdge, fps }) {
  const width = `max(2,min(iw,if(gte(iw,ih),${longEdge},${shortEdge})))`;
  const height = `max(2,min(ih,if(gte(iw,ih),${shortEdge},${longEdge})))`;
  const scale = `scale=w='${width}':h='${height}':force_original_aspect_ratio=decrease:force_divisible_by=2`;
  const audioArgs = audio ? [
    "-map", `0:${audio.index}`, "-c:a", "aac", "-b:a", `${audioKbps}k`,
    "-ac", String(audioChannels),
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

async function compressWithFFmpeg(file, { onProgress, signal }) {
  signal.throwIfAborted();
  progressUpdate(onProgress, "압축 엔진 불러오는 중", 4);
  const { FFmpeg } = await import("./vendor/ffmpeg/index.js");
  signal.throwIfAborted();
  const ffmpeg = new FFmpeg();
  const terminate = () => ffmpeg.terminate();
  signal.addEventListener("abort", terminate, { once: true });

  try {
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

    const sourceChannels = source.audio ? source.audio.channels || 1 : 0;
    let budget = TARGET_BYTES;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const settings = getSettings(budget, source.duration, sourceChannels);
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

async function compressWithBrowser(file, onProgress, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./browser-compression.js", import.meta.url), { type: "module" });
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      worker.onerror = () => resolve(null);
      worker.onmessage = ({ data }) => {
        if (data.progress !== undefined) onProgress(data.progress);
        else resolve(data.result);
      };
      worker.postMessage(file);
    });
  } finally {
    signal.removeEventListener("abort", abort);
    worker.terminate();
  }
}

export async function compressVideo(file, { onProgress, signal }) {
  signal.throwIfAborted();
  progressUpdate(onProgress, "동영상 확인 중", 4);
  let browserProgress = 0;
  const browserResult = await compressWithBrowser(file, (fraction) => {
    const value = Math.round(12 + 76 * fraction);
    if (value > browserProgress) {
      browserProgress = value;
      progressUpdate(onProgress, "동영상 압축 중", value);
    }
  }, signal).catch(() => null);
  signal.throwIfAborted();
  if (browserResult) {
    progressUpdate(onProgress, "완료", 100);
    return browserResult.original ? { blob: file, original: true } : browserResult;
  }

  const fallbackStart = browserProgress;
  return compressWithFFmpeg(file, {
    signal,
    onProgress: ({ label, value }) => {
      progressUpdate(onProgress, label, Math.round(fallbackStart + (100 - fallbackStart) * value / 100));
    },
  });
}
