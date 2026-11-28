<div align="center">
  <h1>MP4 압축기</h1>
  <p>영상 파일을 기기 안에서 처리해 <strong>20 MB 미만의 MP4</strong>로 저장합니다.</p>
  <p>
    <a href="https://wonjinyi.github.io/video-compress/">웹에서 실행</a> ·
    <a href="#빠른-시작">빠른 시작</a> ·
    <a href="#사용법">사용법</a> ·
    <a href="#동작-원리">동작 원리</a> ·
    <a href="#빌드와-배포">빌드와 배포</a>
  </p>
  <img src="docs/preview.png" alt="MP4 압축기 화면. 원본 용량, 압축 결과, 동영상 미리보기와 다운로드 버튼이 표시됩니다." width="900">
  <p><sub>Chrome에서 약 12초 길이의 테스트 영상을 압축한 결과</sub></p>
</div>

## 빠른 시작

**Windows**에서는 프로젝트 폴더의 [`start.cmd`](start.cmd)를 더블클릭하면 기본 브라우저가 열립니다. Node.js가 필요하며, 첫 실행 때 npm 패키지를 설치합니다. [Node.js 내려받기](https://nodejs.org/en/download)

터미널에서 실행하려면 프로젝트 폴더에서 아래 명령을 입력합니다.

```sh
npm ci
npm start
```

터미널에 표시된 `Local` 주소를 엽니다. 기본 주소는 `http://127.0.0.1:4173/`입니다. 터미널을 닫으면 로컬 웹앱이 종료됩니다.

## 사용법

1. **MP4 파일 선택**을 누르거나 파일 한 개를 **원본 동영상** 영역에 끌어다 놓습니다.
2. **압축 시작**을 누릅니다. 진행 중에는 **취소**를 누를 수 있습니다. 원본이 이미 20 MB 미만이면 **파일 확인**을 눌러 원본을 그대로 받을 수 있습니다.
3. 결과 용량과 미리보기를 확인한 뒤 **MP4 다운로드**를 누릅니다. 압축된 파일 이름은 `원본이름-compressed.mp4`입니다.

> [!NOTE]
> 기준은 **20,000,000바이트 미만**입니다. 정확히 20,000,000바이트인 영상도 압축 대상입니다.

## 동작 원리

```mermaid
flowchart TD
    accTitle: 브라우저의 MP4 압축 및 다운로드 과정
    A["MP4 분석"] -->|유효한 파일| B{"원본이 20 MB 미만?"}
    A -->|잘못된 파일| I(["입력 오류"])
    B -->|예| C(["원본 다운로드"])
    B -->|아니요| W["브라우저 내장 인코더로 압축"]
    W -->|용량·재생 길이·오디오 확인 통과| G(["미리보기 · 다운로드"])
    W -->|사용할 수 없거나 결과 검증 실패| D["FFmpeg로 압축"]
    D --> E{"결과가 20 MB 미만?"}
    E -->|예| F["재생 길이와 오디오 확인"]
    E -->|20 MB 이상| J{"재시도 가능?"}
    J -->|비트레이트 낮춰 재시도| D
    J -->|아니요| H(["압축 오류"])
    F -->|통과| G(["미리보기 · 다운로드"])
    F -->|실패| H

    classDef process fill:#EAF1FF,stroke:#4267B2,color:#142950
    classDef check fill:#F5F0FF,stroke:#7A62AA,color:#352553
    classDef success fill:#E8F6EE,stroke:#2B7A53,color:#123E29
    classDef error fill:#FDEDEE,stroke:#B95055,color:#6D2227
    class A,D,F,W process
    class B,E,J check
    class C,G success
    class H,I error
```

브라우저의 **Web Worker**에서 MP4를 분석합니다. 영상이 이미 20 MB 미만이면 원본을 반환합니다. 압축이 필요한 영상은 브라우저의 **WebCodecs** 인코더를 먼저 사용합니다. 브라우저에서 해당 영상이나 오디오를 지원하지 않거나 결과가 검증을 통과하지 못하면 FFmpeg.wasm을 불러와 처리합니다. 두 방식 모두 진행률 확인과 취소를 지원하며, 파일은 브라우저 안에 머뭅니다. [Mediabunny](https://github.com/Vanilagy/mediabunny) · [FFmpeg.wasm](https://ffmpegwasm.netlify.app/docs/overview/)

MP4의 형식, 재생 길이, 트랙을 읽습니다. 초기 목표인 **19.4 MB**를 바탕으로 전체 비트레이트를 계산하고, 오디오와 MP4 컨테이너에 필요한 공간을 고려해 영상 비트레이트를 정합니다. 같은 용량에 맞출 때 영상이 길수록 초당 쓸 수 있는 데이터가 줄어듭니다.

```text
전체 비트레이트(kbit/s) ≈ 목표 용량(바이트) × 8 ÷ 재생 길이(초) ÷ 1,000
```

압축하면 영상은 **H.264**, 첫 번째 오디오 트랙은 **AAC**로 저장됩니다. 영상 비율을 유지하며 필요에 따라 해상도, 프레임률, 음질을 낮춥니다. FFmpeg 결과가 20 MB 이상이면 비트레이트를 낮춰 다시 인코딩하며, 최초 시도를 포함해 최대 네 번 시도합니다. 용량 기준을 통과하면 재생 길이와 오디오 트랙을 한 번 더 확인합니다. 조건에 맞는 파일을 만들기 어려우면 오류를 표시합니다.

<details>
  <summary>긴 영상이나 큰 파일은 얼마나 걸리나요?</summary>
  <p>처리 속도와 처리할 수 있는 입력 크기는 영상의 길이, 해상도, 브라우저와 기기의 성능에 따라 달라집니다. 같은 20 MB 제한에서도 영상이 길수록 화질과 음질을 더 낮춰야 할 수 있습니다.</p>
</details>

## 빌드와 배포

`main`에 변경 사항을 푸시하면 GitHub Actions가 빌드한 `dist/`를 GitHub Pages에 배포합니다. [배포 기록](https://github.com/wonjinYi/video-compress/actions/workflows/pages.yml)

```sh
npm ci
npm run build
```

`dist/`에 HTML, CSS, JavaScript와 WebAssembly 엔진이 함께 생성됩니다. 이 디렉터리를 정적 웹 호스팅의 웹 루트로 배포하면 됩니다. `.wasm` 파일의 MIME 유형은 `application/wasm`입니다.

| 파일 | 역할 |
| :-- | :-- |
| [`app/index.html`](app/index.html), [`app/styles.css`](app/styles.css) | 파일 선택, 진행률, 미리보기 화면 |
| [`app/app.js`](app/app.js) | 파일 입력, 취소, 미리보기 및 다운로드 연결 |
| [`app/compression.js`](app/compression.js), [`app/browser-compression.js`](app/browser-compression.js), [`app/compression-settings.js`](app/compression-settings.js) | 브라우저 및 FFmpeg 인코딩, 비트레이트 계산과 결과 검증 |
| [`scripts/build.mjs`](scripts/build.mjs), [`scripts/serve.mjs`](scripts/serve.mjs) | 배포 파일 생성 및 로컬 HTTP 실행 |
