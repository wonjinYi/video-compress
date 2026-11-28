import { compressVideo, LIMIT_BYTES } from "./compression.js";

const byId = (id) => document.getElementById(id);
const inputCard = document.querySelector(".input-card");
const resultCard = document.querySelector(".result-card");
const fileInput = byId("file-input");
const dropzone = byId("dropzone");
const replaceButton = byId("replace");
const compressButton = byId("compress");
const cancelButton = byId("cancel");
const fileDetails = byId("file-details");
const progressArea = byId("progress-area");
const progressBar = byId("progress");
const progressText = byId("progress-text");
const progressNumber = byId("progress-number");
const errorBox = byId("error");
const resultSize = byId("result-size");
const resultNote = byId("result-note");
const preview = byId("preview");
const download = byId("download");
const announcement = byId("announcement");
const emptyResult = resultNote.textContent;
const sizeNumber = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
const percentageNumber = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });

let selectedFile = null;
let currentJob = null;
let resultUrl = null;
let dragDepth = 0;

function formatSize(bytes) {
  if (bytes < 1000) return `${sizeNumber.format(bytes)} B`;
  if (bytes < 1_000_000) return `${sizeNumber.format(Math.floor(bytes / 10) / 100)} KB`;
  return `${sizeNumber.format(Math.floor(bytes / 10_000) / 100)} MB`;
}

function showError(message = "") {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

function showProgress(label, value) {
  progressArea.hidden = false;
  progressText.textContent = label;
  progressNumber.textContent = `${value}%`;
  progressBar.value = value;
}

function clearResult() {
  resultCard.removeAttribute("data-complete");
  resultSize.textContent = "—";
  resultNote.textContent = emptyResult;
  download.hidden = true;
  download.removeAttribute("href");
  preview.hidden = true;
  if (resultUrl) {
    preview.removeAttribute("src");
    preview.load();
    URL.revokeObjectURL(resultUrl);
    resultUrl = null;
  }
}

function showResult(source, { blob, original }) {
  if (blob.size === 0 || blob.size >= LIMIT_BYTES) {
    throw new Error("결과가 20MB 미만인지 확인하지 못했어요.");
  }

  const saved = 100 * (1 - blob.size / source.size);
  const size = formatSize(blob.size);
  resultUrl = URL.createObjectURL(blob);
  download.href = resultUrl;
  download.download = original ? source.name : source.name.replace(/\.mp4$/i, "-compressed.mp4");
  download.hidden = false;
  preview.hidden = false;
  preview.src = resultUrl;
  resultCard.setAttribute("data-complete", "");
  resultSize.textContent = size;
  resultNote.textContent = original
    ? "이미 20MB 미만이라 원본을 받을 수 있어요."
    : `원본보다 ${percentageNumber.format(saved)}% 줄었어요.`;
  announcement.textContent = `결과 용량 ${size}. ${resultNote.textContent}`;
}

function selectFile(files) {
  if (currentJob || !files.length) return;
  const [file] = files;
  if (files.length > 1) {
    showError("MP4 파일을 한 번에 하나씩 선택해 주세요.");
    return;
  }
  if (!/\.mp4$/i.test(file.name) || !file.size) {
    showError("내용이 있는 MP4 파일을 선택해 주세요.");
    return;
  }

  selectedFile = file;
  clearResult();
  showError();
  progressArea.hidden = true;
  dropzone.hidden = true;
  fileDetails.hidden = false;
  byId("file-name").textContent = file.name;
  byId("file-size").textContent = formatSize(file.size);
  byId("original-size").textContent = formatSize(file.size);
  compressButton.textContent = file.size < LIMIT_BYTES ? "파일 확인" : "압축 시작";
  compressButton.disabled = false;
  announcement.textContent = `${file.name}, ${formatSize(file.size)} 선택됨`;
  compressButton.focus();
}

function setBusy(busy) {
  compressButton.disabled = busy || !selectedFile;
  replaceButton.disabled = busy;
  cancelButton.hidden = !busy;
}

async function startCompression() {
  if (!selectedFile || currentJob) return;
  const file = selectedFile;
  const job = new AbortController();
  currentJob = job;
  clearResult();
  showError();
  setBusy(true);
  announcement.textContent = "동영상을 확인하고 있어요.";

  try {
    const result = await compressVideo(file, {
      signal: job.signal,
      onProgress: ({ label, value }) => {
        if (currentJob === job) showProgress(label, value);
      },
    });
    if (currentJob === job) showResult(file, result);
  } catch (error) {
    if (currentJob !== job) return;
    progressArea.hidden = true;
    const message = error instanceof Error && /[가-힣]/u.test(error.message)
      ? error.message
      : "처리 중 문제가 생겼어요. 브라우저를 새로고침하거나 다른 MP4 파일로 다시 시도해 주세요.";
    showError(message);
    console.error(error);
  } finally {
    if (currentJob === job) {
      const focusWasOnCancel = document.activeElement === cancelButton;
      currentJob = null;
      setBusy(false);
      if (focusWasOnCancel) (download.hidden ? compressButton : download).focus();
    }
  }
}

dropzone.addEventListener("click", () => fileInput.click());
replaceButton.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  selectFile(fileInput.files);
  fileInput.value = "";
});
compressButton.addEventListener("click", startCompression);
cancelButton.addEventListener("click", () => {
  const job = currentJob;
  currentJob = null;
  job?.abort();
  setBusy(false);
  progressArea.hidden = true;
  announcement.textContent = "압축을 취소했어요.";
  compressButton.focus();
});

function isFileDrag(event) {
  return event.dataTransfer?.types.includes("Files");
}

window.addEventListener("dragover", (event) => {
  if (isFileDrag(event)) event.preventDefault();
});
window.addEventListener("drop", (event) => {
  if (isFileDrag(event)) event.preventDefault();
});
inputCard.addEventListener("dragenter", (event) => {
  if (!isFileDrag(event)) return;
  dragDepth += 1;
  if (!currentJob) inputCard.setAttribute("data-dragging", "");
});
inputCard.addEventListener("dragover", (event) => {
  if (isFileDrag(event)) event.dataTransfer.dropEffect = currentJob ? "none" : "copy";
});
inputCard.addEventListener("dragleave", (event) => {
  if (!isFileDrag(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) inputCard.removeAttribute("data-dragging");
});
inputCard.addEventListener("drop", (event) => {
  dragDepth = 0;
  inputCard.removeAttribute("data-dragging");
  if (isFileDrag(event)) selectFile(event.dataTransfer.files);
});

preview.addEventListener("error", () => {
  if (!resultUrl || !preview.error) return;
  preview.hidden = true;
  resultNote.textContent += " 이 브라우저에서 미리보기를 재생할 수 없어요.";
});
