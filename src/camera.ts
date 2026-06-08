export type FrameMode = 'rVFC' | 'rAF';
export type FrameCallback = (video: HTMLVideoElement, presentedTime: number, frameMode: FrameMode) => void;

export class Camera {
  private stream: MediaStream | null = null;
  private rafId = 0;
  private running = false;

  constructor(private video: HTMLVideoElement) {}

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'environment',  // 후면 카메라
        width:  { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 60 },
      },
      audio: false,
    });

    this.video.srcObject = this.stream;
    await new Promise<void>((resolve, reject) => {
      this.video.onloadedmetadata = () => resolve();
      this.video.onerror = reject;
    });
    await this.video.play();
  }

  /**
   * requestVideoFrameCallback가 지원되면 이를 사용하고,
   * 미지원 브라우저에서는 requestAnimationFrame으로 fallback.
   *
   * frameMode를 콜백에 전달해 CSV에서 capture 측정 유효성을 구분한다.
   *   rVFC: presentationTime = 실제 프레임 캡처 시각 → capture 측정 유효
   *   rAF : performance.now() = JS 콜백 호출 시각  → capture ≈ 0ms (측정 무의미)
   */
  beginFrameLoop(onFrame: FrameCallback): void {
    this.running = true;

    if ('requestVideoFrameCallback' in this.video) {
      const tick = (_now: DOMHighResTimeStamp, meta: VideoFrameCallbackMetadata) => {
        if (!this.running) return;
        onFrame(this.video, meta.presentationTime, 'rVFC');
        (this.video as HTMLVideoElement & { requestVideoFrameCallback: (cb: VideoFrameRequestCallback) => number })
          .requestVideoFrameCallback(tick);
      };
      (this.video as HTMLVideoElement & { requestVideoFrameCallback: (cb: VideoFrameRequestCallback) => number })
        .requestVideoFrameCallback(tick);
    } else {
      // rAF fallback: presentedTime = performance.now() (실제 캡처 시각 아님)
      // CSV의 frameMode='rAF' 행은 capture_ms 컬럼을 분석에서 제외할 것
      const tick = () => {
        if (!this.running) return;
        if (this.video.readyState >= 2) {
          onFrame(this.video, performance.now(), 'rAF');
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.stream?.getTracks().forEach(t => t.stop());
    this.video.srcObject = null;
    this.stream = null;
  }

  get videoWidth(): number  { return this.video.videoWidth; }
  get videoHeight(): number { return this.video.videoHeight; }
}
