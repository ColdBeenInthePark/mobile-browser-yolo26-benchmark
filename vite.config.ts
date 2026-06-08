import { defineConfig, type Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import fs from 'node:fs';
import path from 'node:path';

/**
 * ORT WASM/MJS 파일을 Vite 모듈 그래프 밖에서 직접 서빙하는 플러그인.
 *
 * onnxruntime-web이 내부적으로 dynamic import('/ort/...mjs') 를 수행할 때
 * Vite가 public/ 의 파일을 모듈로 처리하려 하면 오류가 발생한다.
 * 이 플러그인은 /ort/* 요청을 node_modules dist 에서 raw 파일로 직접 응답해
 * Vite 모듈 파이프라인을 완전히 우회한다.
 */
function ortServePlugin(): Plugin {
  // process.cwd() 는 항상 프로젝트 루트를 가리킨다 (__dirname 은 ESM 환경에서 불안정)
  const ortDist = path.resolve(process.cwd(), 'node_modules/onnxruntime-web/dist');

  return {
    name: 'ort-serve',

    // ── 개발 서버: 커스텀 미들웨어로 /ort/* 를 직접 파일로 응답 ──────────────
    configureServer(server) {
      server.middlewares.use('/ort', (req, res, next) => {
        // connect가 마운트 경로 '/ort' 를 req.url 에서 이미 제거하므로
        // req.url = '/ort-wasm-simd-threaded.jsep.mjs' (또는 ?t=xxxx 쿼리 포함)
        // Vite dev 서버는 모듈 요청에 ?t=타임스탬프 를 붙여 캐시버스팅하므로
        // 반드시 쿼리스트링을 제거한 뒤 파일명을 추출해야 한다.
        const rawUrl   = req.url ?? '';
        const pathname = rawUrl.split('?')[0]; // ?t=xxxx 제거
        const filename = pathname.replace(/^\//, '');
        if (!filename) { next(); return; }

        const filePath = path.join(ortDist, filename);
        if (!fs.existsSync(filePath)) {
          console.warn('[ort-serve] 파일 없음:', filePath, '(url:', rawUrl, ')');
          next();
          return;
        }

        const ext = path.extname(filename).toLowerCase();
        const mime =
          ext === '.wasm' ? 'application/wasm' :
          ext === '.mjs'  ? 'text/javascript'  :
          ext === '.js'   ? 'text/javascript'  : 'application/octet-stream';

        // SharedArrayBuffer 가 필요한 스레드 WASM 을 위해
        // Worker 컨텍스트에서도 COOP/COEP 를 설정한다
        res.setHeader('Content-Type', mime);
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');

        console.info('[ort-serve] 서빙:', filename, `(${mime})`);

        const stream = fs.createReadStream(filePath);
        stream.on('error', (err) => {
          console.error('[ort-serve] 스트림 오류:', err);
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
      });
    },

    // ── 프로덕션 빌드: dist/ort/ 에 필요한 파일을 에셋으로 내보냄 ─────────────
    generateBundle() {
      const needed = [
        'ort-wasm-simd-threaded.jsep.mjs',
        'ort-wasm-simd-threaded.jsep.wasm',
        'ort-wasm-simd-threaded.mjs',
        'ort-wasm-simd-threaded.wasm',
      ];
      for (const file of needed) {
        const srcPath = path.join(ortDist, file);
        if (fs.existsSync(srcPath)) {
          this.emitFile({
            type: 'asset',
            fileName: `ort/${file}`,
            source: fs.readFileSync(srcPath),
          });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [basicSsl(), ortServePlugin()],
  server: {
    https: true,
    port: 5173,
    host: true,
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
  preview: {
    https: true,
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  assetsInclude: ['**/*.onnx'],
});
