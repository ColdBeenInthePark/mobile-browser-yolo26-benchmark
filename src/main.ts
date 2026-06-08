import { Camera } from './camera';
import { preprocess, releasePreprocessResources } from './preprocess';
import { type ModelKey, YoloInference } from './inference';
import { postprocess, logOutputShape } from './postprocess';
import { Renderer } from './render';
import { PerformanceTimer } from './timer';
import {
  setStatus, setBadge, setControlsRunning, updateHUD, updateMemBar, downloadCSV,
} from './ui';

const video       = document.getElementById('video')    as HTMLVideoElement;
const overlay     = document.getElementById('overlay')  as HTMLCanvasElement;
const btnStart    = document.getElementById('btn-start')  as HTMLButtonElement;
const btnStop     = document.getElementById('btn-stop')   as HTMLButtonElement;
const btnExport   = document.getElementById('btn-export') as HTMLButtonElement;
const modelSelect  = document.getElementById('model-select')  as HTMLSelectElement;
const deviceSelect = document.getElementById('device-select') as HTMLSelectElement;

const camera   = new Camera(video);
const engine   = new YoloInference();
const renderer = new Renderer(overlay);
const timer    = new PerformanceTimer();

const MAX_FRAMES = 300;

let running     = false;
let stopping    = false;
let firstFrame  = true;         // 첫 프레임에서 출력 형상 로깅용
let pendingInference = false;   // 동시에 두 추론이 겹치지 않도록
let frameCount  = 0;            // 측정된 프레임 수 (MAX_FRAMES 도달 시 자동 정지)

// ── OOM 방지: 메모리 임계치 초과 시 자동 정지 ──────────────────────────────
timer.onMemoryExceeded = () => {
  console.warn('[main] 메모리 임계치 초과 — 자동 정지');
  setStatus('⚠ 메모리 임계치 초과. 자동으로 정지했습니다. CSV를 저장하세요.');
  void stopSession();
};

// ── UI 이벤트 ────────────────────────────────────────────────────────────────
btnStart.addEventListener('click', () => startSession());
btnStop.addEventListener('click',  () => void stopSession());
btnExport.addEventListener('click', () => {
  const csv = timer.exportCSV();
  downloadCSV(csv, modelSelect.value, deviceSelect.value);
});

async function startSession(): Promise<void> {
  if (stopping) return;

  const modelKey = modelSelect.value as ModelKey;
  setControlsRunning(true);
  setStatus(`YOLO26${modelKey} 모델 로딩 중…`);
  setBadge('unknown');
  timer.reset();
  renderer.clear();
  firstFrame = true;

  try {
    await camera.start();
  } catch (e) {
    setStatus('카메라 접근 실패: ' + (e as Error).message);
    setControlsRunning(false);
    return;
  }

  try {
    setStatus('WASM 런타임 초기화 중… (첫 로드 시 수십 초 소요)');
    await engine.load(modelKey);
    setBadge(engine.executionProvider);
    setStatus(`추론 실행 중 (${engine.executionProvider.toUpperCase()})`);
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    console.error('[main] 모델 로드 실패:', e);
    setStatus(`모델 로드 실패: ${msg}`);
    setBadge('error');
    camera.stop();
    setControlsRunning(false);
    return;
  }

  running = true;
  stopping = false;
  pendingInference = false;
  frameCount = 0;

  camera.beginFrameLoop(onFrame);
}

async function stopSession(): Promise<void> {
  if (stopping) return;
  stopping = true;
  running = false;
  camera.stop();
  renderer.release();
  releasePreprocessResources();

  const recs = timer.getStats();
  if (recs.e2e.mean > 0) {
    setStatus(
      `완료 — 평균 E2E ${recs.e2e.mean.toFixed(1)}ms · 추론 ${recs.inference.mean.toFixed(1)}ms · ${recs.fps}fps`
    );
    (document.getElementById('btn-export') as HTMLButtonElement).disabled = false;
  } else {
    setStatus('정지됨');
  }

  try {
    await engine.release();
  } catch (e) {
    console.warn('[main] 세션 해제 실패:', e);
  } finally {
    stopping = false;
    setControlsRunning(false);
  }
}

// ── 프레임 루프 ──────────────────────────────────────────────────────────────
async function onFrame(
  vid: HTMLVideoElement,
  presentedTime: number,
  frameMode: import('./camera').FrameMode,
): Promise<void> {
  if (!running) return;

  // 이전 추론이 아직 진행 중이면 이번 프레임은 건너뜀 (backpressure)
  if (pendingInference) return;
  pendingInference = true;

  // frameMode를 timer에 전달해 CSV에서 capture 측정 유효성을 구분한다.
  //   rVFC: presentationTime = 실제 프레임 캡처 시각 → capture 단계 유효
  //   rAF : performance.now()                        → capture ≈ 0ms (무의미)
  timer.startFrameAt(presentedTime, frameMode);

  // ── 1. Capture ──────────────────────────────────────────────────────────────
  // requestVideoFrameCallback이 불린 시점이 캡처 완료 시점이므로
  // mark('capture')를 바로 찍는다
  timer.mark('capture');

  // ── 2. Preprocess ───────────────────────────────────────────────────────────
  const { tensor: float32, padInfo } = preprocess(vid);
  timer.mark('preprocess');

  // ── 3. Inference ────────────────────────────────────────────────────────────
  let inferResult;
  try {
    inferResult = await engine.run(float32);
  } catch (e) {
    console.error('[inference] 오류:', e);
    pendingInference = false;
    return;
  }
  timer.mark('inference');

  // 첫 프레임에서 출력 형상 확인 (디버깅)
  if (firstFrame) {
    logOutputShape(inferResult.output);
    firstFrame = false;
  }

  // ── 4. Postprocess ──────────────────────────────────────────────────────────
  const detections = postprocess(inferResult.output, padInfo);

  // ── OOM 방지: 추론 결과 텐서 즉시 해제 ──────────────────────────────────────
  inferResult.output.dispose();

  timer.mark('postprocess');

  // ── 5. Render ───────────────────────────────────────────────────────────────
  renderer.draw(detections, padInfo.src_w, padInfo.src_h);
  timer.mark('render');

  // ── 측정 마무리 ─────────────────────────────────────────────────────────────
  const record = timer.endFrame();
  if (record) {
    frameCount++;
    const stats = timer.getStats(60); // 최근 60프레임 기준 통계
    updateHUD(stats, record);
    updateMemBar(record.memoryMB);

    if (frameCount >= MAX_FRAMES) {
      setStatus(`✓ ${MAX_FRAMES}프레임 수집 완료. CSV를 저장하세요.`);
      pendingInference = false;
      void stopSession();
      return;
    }
  }

  pendingInference = false;
}

// 앱 초기화 시 상태 표시
setStatus('모델을 선택하고 Start를 누르세요.');
setControlsRunning(false);
