import * as ort from 'onnxruntime-web';
import { MODEL_INPUT_SIZE } from './preprocess';

// WASM/JSEP 파일 경로 — 커스텀 미들웨어가 /ort/* 요청을 node_modules에서 서빙
ort.env.wasm.wasmPaths = '/ort/';

// 모바일에서 멀티스레드 WASM은 메모리 압박이 크다.
// numThreads=1 로 고정하면 SharedArrayBuffer 의존도는 유지되나
// Worker 풀 생성에 따른 추가 메모리/지연을 방지한다.
ort.env.wasm.numThreads = 1;

/** true면 WebGPU EP를 시도하지 않고 WASM만 사용한다 (WebGPU 대조 실험 시 false). */
const FORCE_WASM_EP = true;

export type ExecutionProvider = 'webgpu' | 'wasm';

export interface InferenceResult {
  output: ort.Tensor;
  executionProvider: ExecutionProvider;
}

/**
 * WebGPU 어댑터가 실제로 존재하는지 확인한다.
 * navigator.gpu 프로퍼티 존재 여부만으로는 불충분하며,
 * requestAdapter() 가 null 을 반환하면 WebGPU 미지원 기기다.
 */
async function checkWebGPU(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    const adapter = await (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } })
      .gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

export type ModelKey = 'n' | 's' | 'm' | 'x';

export class YoloInference {
  private session: ort.InferenceSession | null = null;
  private _ep: ExecutionProvider = 'wasm';

  get executionProvider(): ExecutionProvider { return this._ep; }

  async load(modelKey: ModelKey): Promise<void> {
    if (this.session) {
      await this.session.release();
      this.session = null;
    }

    const modelPath = `/models/yolo26${modelKey}.onnx`;

    const baseOptions: ort.InferenceSession.SessionOptions = {
      graphOptimizationLevel: 'all',
      executionMode: 'sequential',
    };

    if (!FORCE_WASM_EP) {
      const webgpuAvailable = await checkWebGPU();

      if (webgpuAvailable) {
        try {
          this.session = await ort.InferenceSession.create(modelPath, {
            ...baseOptions,
            executionProviders: ['webgpu'],
          });
          this._ep = 'webgpu';
          console.info('[inference] 세션 생성 완료 (webgpu)');
          return;
        } catch (e) {
          console.warn('[inference] WebGPU 세션 생성 실패, WASM으로 fallback:', e);
        }
      } else {
        console.info('[inference] WebGPU 미지원 기기 — WASM으로 fallback');
      }
    }

    console.info('[inference] WASM 전용 모드 — 세션 생성');
    this.session = await ort.InferenceSession.create(modelPath, {
      ...baseOptions,
      executionProviders: ['wasm'],
    });
    this._ep = 'wasm';
  }

  async run(data: Float32Array): Promise<InferenceResult> {
    if (!this.session) throw new Error('Session not loaded');

    const inputName = this.session.inputNames[0];

    // preprocess.ts는 Float32Array 버퍼를 프레임 간 재사용한다.
    // ORT WebGPU EP가 GPU 업로드 중 같은 버퍼에 다음 프레임이 쓰이면
    // 입력 데이터가 오염되므로, slice()로 독립 복사본을 전달한다.
    const inputTensor = new ort.Tensor('float32', data.slice(), [1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]);

    const outputs = await this.session.run({ [inputName]: inputTensor });
    inputTensor.dispose();

    const outputName = this.session.outputNames[0];
    return { output: outputs[outputName], executionProvider: this._ep };
  }

  async release(): Promise<void> {
    await this.session?.release();
    this.session = null;
  }
}
