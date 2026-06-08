import type { Detection } from './postprocess';

// 클래스마다 고유 색상을 결정 (HSL 사용)
function classColor(classId: number): string {
  const hue = (classId * 47) % 360;
  return `hsl(${hue}, 85%, 55%)`;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  /**
   * video 요소 크기에 맞게 캔버스를 조정하고 검출 결과를 그린다.
   * videoWidth/videoHeight 기준 좌표를 canvas 표시 크기로 스케일링한다.
   */
  draw(detections: Detection[], videoWidth: number, videoHeight: number): void {
    const { canvas, ctx } = this;

    // 캔버스 해상도를 표시 크기에 맞게 유지
    const displayW = canvas.clientWidth;
    const displayH = canvas.clientHeight;
    if (canvas.width !== displayW || canvas.height !== displayH) {
      canvas.width  = displayW;
      canvas.height = displayH;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (detections.length > 0) {
      const scaleX = canvas.width  / videoWidth;
      const scaleY = canvas.height / videoHeight;

      for (const det of detections) {
        const x1 = det.x1 * scaleX;
        const y1 = det.y1 * scaleY;
        const bw  = (det.x2 - det.x1) * scaleX;
        const bh  = (det.y2 - det.y1) * scaleY;

        const color = classColor(det.classId);

        // 박스
        ctx.strokeStyle = color;
        ctx.lineWidth   = 2;
        ctx.strokeRect(x1, y1, bw, bh);

        // 라벨 배경
        const label  = `${det.label} ${(det.score * 100).toFixed(0)}%`;
        ctx.font     = '12px SF Mono, Consolas, monospace';
        const tw     = ctx.measureText(label).width;
        const th     = 16;
        ctx.fillStyle = color;
        ctx.fillRect(x1, y1 - th, tw + 6, th);

        // 라벨 텍스트
        ctx.fillStyle = '#000';
        ctx.fillText(label, x1 + 3, y1 - 3);
      }
    }

    // Canvas 2D 명령을 동기 flush한다.
    // 탐지 여부와 관계없이 항상 호출해 render_ms 측정 기준의 일관성을 보장한다.
    ctx.getImageData(0, 0, 1, 1);
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  release(): void {
    this.clear();
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}
