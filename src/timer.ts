export type Stage = 'capture' | 'preprocess' | 'inference' | 'postprocess' | 'render';
export type FrameMode = 'rVFC' | 'rAF';

const STAGES: Stage[] = ['capture', 'preprocess', 'inference', 'postprocess', 'render'];

export interface FrameRecord {
  frameIndex: number;
  timestamp: number;
  // rVFC = requestVideoFrameCallback 경로 (capture 측정 유효)
  // rAF  = requestAnimationFrame fallback  (capture≈0ms, 측정 무의미)
  frameMode: FrameMode;
  capture: number;
  preprocess: number;
  inference: number;
  postprocess: number;
  render: number;
  e2e: number;
  memoryMB: number;
}

interface StageStats {
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
}

export interface AllStats {
  capture: StageStats;
  preprocess: StageStats;
  inference: StageStats;
  postprocess: StageStats;
  render: StageStats;
  e2e: StageStats;
  fps: number;
}

const RING_SIZE = 300;
const MEM_THRESHOLD_MB = 1200; // 1.2 GB — 초과 시 자동 정지

export class PerformanceTimer {
  private marks = new Map<Stage, number>();
  private frameStart = 0;
  private currentFrameMode: FrameMode = 'rAF';

  // 최근 RING_SIZE 프레임 — HUD 실시간 통계용 (링버퍼)
  private buffer: FrameRecord[] = [];
  private head = 0;
  private count = 0;

  // 세션 전체 프레임 — CSV 내보내기용 (무제한 누적)
  private allRecords: FrameRecord[] = [];

  private frameIndex = 0;
  private lastFpsTime = 0;
  private fpsFrameCount = 0;
  private currentFps = 0;

  onMemoryExceeded?: () => void;

  // 링버퍼에서 유효한 레코드를 최신순으로 최대 n개 가져온다
  private getRecords(n = RING_SIZE): FrameRecord[] {
    const total = Math.min(this.count, RING_SIZE);
    const take = Math.min(n, total);
    const result: FrameRecord[] = new Array(take);
    for (let i = 0; i < take; i++) {
      const idx = (this.head - take + i + RING_SIZE) % RING_SIZE;
      result[i] = this.buffer[idx];
    }
    return result;
  }

  startFrame(): void {
    this.startFrameAt(performance.now(), 'rAF');
  }

  startFrameAt(startTimestamp: number, frameMode: FrameMode): void {
    this.frameStart = startTimestamp;
    this.currentFrameMode = frameMode;
    // 프레임이 중단된 경우 다음 프레임에 이전 mark가 섞이지 않도록 초기화한다.
    this.marks.clear();
  }

  mark(stage: Stage): void {
    this.marks.set(stage, performance.now());
  }

  endFrame(): FrameRecord | null {
    const now = performance.now();

    // FPS 계산 (1초 슬라이딩 윈도우)
    this.fpsFrameCount++;
    if (now - this.lastFpsTime >= 1000) {
      this.currentFps = this.fpsFrameCount;
      this.fpsFrameCount = 0;
      this.lastFpsTime = now;
    }

    const stageMarks = STAGES.map(s => this.marks.get(s) ?? 0);
    if (stageMarks.some(t => t === 0)) return null;

    const cap  = Math.max(0, stageMarks[0] - this.frameStart);
    const pre  = Math.max(0, stageMarks[1] - stageMarks[0]);
    const inf  = Math.max(0, stageMarks[2] - stageMarks[1]);
    const post = Math.max(0, stageMarks[3] - stageMarks[2]);
    const ren  = Math.max(0, stageMarks[4] - stageMarks[3]);
    const e2e  = Math.max(0, now - this.frameStart);

    // performance.memory는 Chrome 전용 비표준 API
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } })
      .memory?.usedJSHeapSize;
    const memoryMB = typeof mem === 'number' ? mem / (1024 * 1024) : Number.NaN;

    const record: FrameRecord = {
      frameIndex: this.frameIndex++,
      timestamp: now,
      frameMode: this.currentFrameMode,
      capture: cap,
      preprocess: pre,
      inference: inf,
      postprocess: post,
      render: ren,
      e2e,
      memoryMB,
    };

    // 링버퍼 — 최근 RING_SIZE 프레임만 유지 (HUD 통계용)
    if (this.buffer.length < RING_SIZE) {
      this.buffer.push(record);
    } else {
      this.buffer[this.head] = record;
    }
    this.head = (this.head + 1) % RING_SIZE;
    this.count = Math.min(this.count + 1, RING_SIZE);

    // 전체 누적 — CSV 내보내기용 (세션 내내 손실 없이 저장)
    this.allRecords.push(record);

    this.marks.clear();

    if (Number.isFinite(memoryMB) && memoryMB > MEM_THRESHOLD_MB) {
      this.onMemoryExceeded?.();
    }

    return record;
  }

  getStats(n = RING_SIZE): AllStats {
    const recs = this.getRecords(n);
    if (recs.length === 0) {
      const empty: StageStats = { mean: 0, p50: 0, p95: 0, p99: 0, min: 0, max: 0 };
      return { capture: empty, preprocess: empty, inference: empty, postprocess: empty, render: empty, e2e: empty, fps: 0 };
    }

    const calcStats = (values: number[]): StageStats => {
      const sorted = [...values].sort((a, b) => a - b);
      const n = sorted.length;
      const mean = sorted.reduce((s, v) => s + v, 0) / n;
      return {
        mean,
        p50: sorted[Math.floor(n * 0.50)],
        p95: sorted[Math.floor(n * 0.95)],
        p99: sorted[Math.floor(n * 0.99)],
        min: sorted[0],
        max: sorted[n - 1],
      };
    };

    return {
      capture:    calcStats(recs.map(r => r.capture)),
      preprocess: calcStats(recs.map(r => r.preprocess)),
      inference:  calcStats(recs.map(r => r.inference)),
      postprocess:calcStats(recs.map(r => r.postprocess)),
      render:     calcStats(recs.map(r => r.render)),
      e2e:        calcStats(recs.map(r => r.e2e)),
      fps: this.currentFps,
    };
  }

  getLastRecord(): FrameRecord | null {
    if (this.count === 0) return null;
    const idx = (this.head - 1 + RING_SIZE) % RING_SIZE;
    return this.buffer[idx];
  }

  exportCSV(): string {
    // allRecords: 세션 전체 프레임 (링버퍼 300프레임 한도 없음)
    const recs = this.allRecords;
    const header = 'frameIndex,timestamp,frameMode,capture_ms,preprocess_ms,inference_ms,postprocess_ms,render_ms,e2e_ms,memory_MB';
    const rows = recs.map(r =>
      [r.frameIndex, r.timestamp.toFixed(3), r.frameMode,
       r.capture.toFixed(3), r.preprocess.toFixed(3),
       r.inference.toFixed(3), r.postprocess.toFixed(3), r.render.toFixed(3),
       r.e2e.toFixed(3), Number.isFinite(r.memoryMB) ? r.memoryMB.toFixed(1) : ''].join(',')
    );
    return [header, ...rows].join('\n');
  }

  reset(): void {
    this.buffer = [];
    this.head = 0;
    this.count = 0;
    this.allRecords = [];
    this.frameIndex = 0;
    this.marks.clear();
    this.currentFrameMode = 'rAF';
    this.fpsFrameCount = 0;
    this.lastFpsTime = 0;
    this.currentFps = 0;
  }
}
