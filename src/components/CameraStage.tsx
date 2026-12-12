/**
 * 相機與雙層 Canvas 渲染舞台元件（CameraStage）。
 *
 * 負責：
 * 1. 管理 WebRTC 相機串流（支援前/後鏡頭 facingMode: 'user' | 'environment' 切換）或本地測試影片播放。
 * 2. 逐幀 requestAnimationFrame 管線：
 *    - 擷取影格（前置自拍鏡頭自動水平鏡像，讓使用者左右體感一致）
 *    - 手刻 5x5 高斯濾波 + YUV-Y 通道 8x8 CLAHE 影像前處理
 *    - Before / After 左右滑動分割對比畫面合成（支援滑鼠與手機觸控即時拖曳分割線）
 *    - MediaPipe Pose 骨架推論 + 定時 Raw 原始影像對照推論（量化前處理提升之關節可見度）
 *    - EMA 平滑濾波 + 動作狀態機判定 + 頂層 Canvas 骨架與違規紅線 HUD 渲染。
 */

import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { MoveHorizontal, AlertTriangle } from 'lucide-react';
import {
  MAX_MISSING_FRAMES,
  MIN_LANDMARK_VISIBILITY,
  POSE_SKELETON_CONNECTIONS,
  PROCESS_TARGET_WIDTH,
} from '../config/constants';
import { BaseExercise } from '../exercises/baseExercise';
import type {
  ExerciseFeedback,
  FacingMode,
  FrameMetrics,
  LandmarksMap,
  PreprocessConfig,
} from '../types/fitness';
import { EMASmoother } from '../utils/geometry';
import { PoseEstimatorService } from '../utils/poseEstimator';
import { CanvasImagePreprocessor } from '../utils/preprocessing';

export interface CameraStageHandle {
  getDisplayCanvas: () => HTMLCanvasElement | null;
  getOverlayCanvas: () => HTMLCanvasElement | null;
}

interface CameraStageProps {
  analyzer: BaseExercise;
  smoother: EMASmoother;
  preprocessConfig: PreprocessConfig;
  facingMode: FacingMode;
  isPaused: boolean;
  uploadedVideoUrl: string | null;
  onSplitRatioChange: (ratio: number) => void;
  onFrameResult: (feedback: ExerciseFeedback, metrics: FrameMetrics) => void;
  onModelStatusChange: (status: 'loading' | 'ready' | 'error', message?: string) => void;
}

export const CameraStage = React.forwardRef<CameraStageHandle, CameraStageProps>(
  (
    {
      analyzer,
      smoother,
      preprocessConfig,
      facingMode,
      isPaused,
      uploadedVideoUrl,
      onSplitRatioChange,
      onFrameResult,
      onModelStatusChange,
    },
    ref,
  ) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);

    // 離屏處理專用 Canvas（原始影格擷取與前處理推論來源）
    const rawOffscreenRef = useRef<HTMLCanvasElement | null>(null);
    const procOffscreenRef = useRef<HTMLCanvasElement | null>(null);

    const preprocessorRef = useRef(new CanvasImagePreprocessor());
    const estimatorRef = useRef(new PoseEstimatorService());

    const [cameraError, setCameraError] = useState<string | null>(null);
    const [isDraggingSplit, setIsDraggingSplit] = useState(false);

    // 使用 ref 讓 rAF 迴圈隨時讀取最新設定而不需頻繁重啟攝影機
    const configRef = useRef(preprocessConfig);
    configRef.current = preprocessConfig;
    const analyzerRef = useRef(analyzer);
    analyzerRef.current = analyzer;
    const smootherRef = useRef(smoother);
    smootherRef.current = smoother;
    const isPausedRef = useRef(isPaused);
    isPausedRef.current = isPaused;
    const facingModeRef = useRef(facingMode);
    facingModeRef.current = facingMode;
    const uploadedUrlRef = useRef(uploadedVideoUrl);
    uploadedUrlRef.current = uploadedVideoUrl;
    const onFrameResultRef = useRef(onFrameResult);
    onFrameResultRef.current = onFrameResult;

    const cachedRawImageDataRef = useRef<ImageData | null>(null);
    const lastFeedbackRef = useRef<ExerciseFeedback | null>(null);
    const lastSmoothedRef = useRef<LandmarksMap | null>(null);
    const lastRawVisRef = useRef<number>(0);

    useImperativeHandle(ref, () => ({
      getDisplayCanvas: () => displayCanvasRef.current,
      getOverlayCanvas: () => overlayCanvasRef.current,
    }));

    // 1. 初始化 MediaPipe PoseLandmarker
    useEffect(() => {
      let cancelled = false;
      onModelStatusChange('loading', '正在載入 MediaPipe Pose 姿態模型...');
      estimatorRef.current
        .init()
        .then(() => {
          if (!cancelled) onModelStatusChange('ready');
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            const msg = err instanceof Error ? err.message : String(err);
            onModelStatusChange('error', `姿態模型載入失敗：${msg}`);
          }
        });

      const estimator = estimatorRef.current;
      return () => {
        cancelled = true;
        estimator.close();
      };
    }, [onModelStatusChange]);

    // 2. 管理相機串流（支援前/後鏡頭切換）或上傳之測試影片
    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;

      let activeStream: MediaStream | null = null;
      let cancelled = false;
      setCameraError(null);
      cachedRawImageDataRef.current = null;

      const setupSource = async () => {
        // 先停止既有串流
        if (video.srcObject instanceof MediaStream) {
          video.srcObject.getTracks().forEach((t) => t.stop());
          video.srcObject = null;
        }

        if (uploadedVideoUrl) {
          video.src = uploadedVideoUrl;
          video.loop = true;
          video.muted = true;
          video.playsInline = true;
          try {
            await video.play();
          } catch {
            // 等待使用者互動播放
          }
          return;
        }

        video.removeAttribute('src');
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError('此瀏覽器不支援相機存取（請確認使用 HTTPS 或 localhost 開啟）。');
          return;
        }

        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          activeStream = stream;
          video.srcObject = stream;
          video.playsInline = true;
          video.muted = true;
          await video.play();
        } catch (err: unknown) {
          if (!cancelled) {
            const detail = err instanceof Error ? err.message : String(err);
            setCameraError(
              `無法開啟攝影機（${detail}）。您可允許相機權限，或在右側/上方載入本地 .mp4 測試影片進行演示。`,
            );
          }
        }
      };

      void setupSource();

      return () => {
        cancelled = true;
        if (activeStream) {
          activeStream.getTracks().forEach((t) => t.stop());
        }
      };
    }, [facingMode, uploadedVideoUrl]);

    // 同步暫停 / 播放本地測試影片
    useEffect(() => {
      const video = videoRef.current;
      if (!video || !uploadedVideoUrl) return;
      if (isPaused) {
        video.pause();
      } else {
        void video.play().catch(() => {});
      }
    }, [isPaused, uploadedVideoUrl]);

    // 3. 繪製頂層骨架、核心關節點、違規紅色肢段、即時夾角與角落視覺 Debug 標籤
    const drawOverlayHUD = useCallback(
      (
        ctx: CanvasRenderingContext2D,
        width: number,
        height: number,
        landmarks: LandmarksMap | null,
        feedback: ExerciseFeedback,
        cfg: PreprocessConfig,
      ) => {
        ctx.clearRect(0, 0, width, height);

        // 若開啟 Before/After 分割視圖，於 Canvas 上繪製分隔線與左右對照角標（確保 PNG 截圖亦完整保留）
        if (cfg.splitView) {
          const splitX = Math.round(width * cfg.splitRatio);
          ctx.save();
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(splitX, 0);
          ctx.lineTo(splitX, height);
          ctx.stroke();

          // 左半 Before (RAW) 標籤與右半 After (前處理) 標籤
          ctx.font = '600 11px system-ui, "Microsoft JhengHei", sans-serif';
          const leftBadge = '原始畫面 RAW';
          const rightBadge = `前處理 (${CanvasImagePreprocessor.describeMode(cfg)})`;

          const lw = ctx.measureText(leftBadge).width + 14;
          const rw = ctx.measureText(rightBadge).width + 14;
          const lx = Math.max(8, splitX - lw - 10);
          const rx = Math.min(width - rw - 8, splitX + 10);

          ctx.fillStyle = 'rgba(9, 13, 22, 0.78)';
          ctx.beginPath();
          ctx.roundRect(lx, 12, lw, 22, 6);
          ctx.fill();
          ctx.fillStyle = '#fbbf24';
          ctx.fillText(leftBadge, lx + 7, 27);

          ctx.fillStyle = 'rgba(9, 13, 22, 0.78)';
          ctx.beginPath();
          ctx.roundRect(rx, 12, rw, 22, 6);
          ctx.fill();
          ctx.fillStyle = '#22d3ee';
          ctx.fillText(rightBadge, rx + 7, 27);
          ctx.restore();
        }

        if (landmarks) {
          const faultSet = new Set<string>();
          for (const [u, v] of feedback.faultSegments) {
            faultSet.add(`${u}-${v}`);
            faultSet.add(`${v}-${u}`);
          }
          const coreSet = new Set<number>(feedback.coreLandmarkIds);

          // 繪製骨架連線
          for (const [a, b] of POSE_SKELETON_CONNECTIONS) {
            const ptA = landmarks[a];
            const ptB = landmarks[b];
            if (!ptA || !ptB) continue;
            if (
              ptA.visibility < MIN_LANDMARK_VISIBILITY ||
              ptB.visibility < MIN_LANDMARK_VISIBILITY
            ) {
              continue;
            }

            const isFault = faultSet.has(`${a}-${b}`);
            const isCore = coreSet.has(a) && coreSet.has(b);

            ctx.beginPath();
            ctx.moveTo(ptA.x, ptA.y);
            ctx.lineTo(ptB.x, ptB.y);
            ctx.lineCap = 'round';

            if (isFault) {
              ctx.strokeStyle = '#ef4444';
              ctx.lineWidth = 4.5;
            } else if (isCore) {
              ctx.strokeStyle = '#34d399';
              ctx.lineWidth = 3.2;
            } else {
              ctx.strokeStyle = 'rgba(52, 211, 153, 0.48)';
              ctx.lineWidth = 2;
            }
            ctx.stroke();
          }

          // 繪製關節圓點（忽略臉部 0~10 點以保持畫面清爽）
          for (const key of Object.keys(landmarks)) {
            const idx = Number(key);
            if (idx < 11) continue;
            const pt = landmarks[idx];
            if (!pt || pt.visibility < MIN_LANDMARK_VISIBILITY) continue;

            const isCore = coreSet.has(idx);
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, isCore ? 5.5 : 3.2, 0, Math.PI * 2);
            ctx.fillStyle = isCore ? '#22d3ee' : '#34d399';
            ctx.fill();
            if (isCore) {
              ctx.lineWidth = 1.8;
              ctx.strokeStyle = '#090d16';
              ctx.stroke();
            }
          }

          // 於主運動關節頂點旁標示即時夾角度數（深蹲標於膝蓋 core[2]，彎舉標於手肘 core[1]）
          if (feedback.primaryAngle !== null && feedback.coreLandmarkIds.length >= 3) {
            const vertexId =
              feedback.exerciseKey === 'squat'
                ? feedback.coreLandmarkIds[2]
                : feedback.coreLandmarkIds[1];
            const vPt = landmarks[vertexId];
            if (vPt && vPt.visibility >= MIN_LANDMARK_VISIBILITY) {
              const label = `${Math.round(feedback.primaryAngle)}°`;
              ctx.save();
              ctx.font = '700 14px system-ui, sans-serif';
              const tw = ctx.measureText(label).width;
              const bx = Math.min(width - tw - 16, Math.max(6, vPt.x + 12));
              const by = Math.max(22, vPt.y - 10);

              ctx.fillStyle = 'rgba(9, 13, 22, 0.8)';
              ctx.beginPath();
              ctx.roundRect(bx - 5, by - 14, tw + 10, 20, 5);
              ctx.fill();
              ctx.fillStyle = '#22d3ee';
              ctx.fillText(label, bx, by);
              ctx.restore();
            }
          }
        }

        // 左下角落繪製「側別（Side: L/R）與缺失關節信心度」精簡視覺 Debug 膠囊
        const sideLabel = feedback.activeSide === 'left' ? 'Side: L（左側）' : 'Side: R（右側）';
        let debugText = `${sideLabel} | 必要關節正常`;
        let badgeStroke = 'rgba(52, 211, 153, 0.55)';
        let badgeTextColor = '#6ee7b7';

        if (feedback.missingJoints.length > 0) {
          const shown = feedback.missingJoints
            .slice(0, 2)
            .map((m) => `${m.nameZh}/${m.nameEn} (${m.visibility.toFixed(2)})`)
            .join(', ');
          const extra =
            feedback.missingJoints.length > 2 ? ` +${feedback.missingJoints.length - 2}` : '';
          if (feedback.lowVisFrames <= MAX_MISSING_FRAMES) {
            debugText = `${sideLabel} | 缺少: ${shown}${extra} [緩衝 ${feedback.lowVisFrames}/${MAX_MISSING_FRAMES}]`;
            badgeStroke = 'rgba(251, 191, 36, 0.7)';
            badgeTextColor = '#fcd34d';
          } else {
            debugText = `${sideLabel} | 缺少: ${shown}${extra}`;
            badgeStroke = 'rgba(239, 68, 68, 0.85)';
            badgeTextColor = '#fca5a5';
          }
        }

        ctx.save();
        ctx.font = '600 11px system-ui, "Microsoft JhengHei", sans-serif';
        const dw = Math.min(width - 20, ctx.measureText(debugText).width + 18);
        const dx = 10;
        const dy = 10;
        ctx.fillStyle = 'rgba(9, 13, 22, 0.76)';
        ctx.beginPath();
        ctx.roundRect(dx, dy, dw, 23, 7);
        ctx.fill();
        ctx.strokeStyle = badgeStroke;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = badgeTextColor;
        ctx.fillText(debugText, dx + 9, dy + 15);
        ctx.restore();
      },
      [],
    );

    // 4. 核心即時影像前處理 + 姿態估測主迴圈
    useEffect(() => {
      if (!rawOffscreenRef.current) {
        rawOffscreenRef.current = document.createElement('canvas');
      }
      if (!procOffscreenRef.current) {
        procOffscreenRef.current = document.createElement('canvas');
      }

      let rafId = 0;
      let prevTs = performance.now();
      const fpsWindow: number[] = [];
      let localFrameCounter = 0;

      const tick = () => {
        rafId = requestAnimationFrame(tick);

        const video = videoRef.current;
        const displayCanvas = displayCanvasRef.current;
        const overlayCanvas = overlayCanvasRef.current;
        const rawOffscreen = rawOffscreenRef.current;
        const procOffscreen = procOffscreenRef.current;

        if (!video || !displayCanvas || !overlayCanvas || !rawOffscreen || !procOffscreen) {
          return;
        }

        if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
          return;
        }

        // 計算等比例處理尺寸（標準寬度 640px）
        const aspect = video.videoHeight / video.videoWidth;
        const targetW = PROCESS_TARGET_WIDTH;
        const targetH = Math.max(180, Math.round(targetW * aspect));

        for (const cvs of [rawOffscreen, procOffscreen, displayCanvas, overlayCanvas]) {
          if (cvs.width !== targetW || cvs.height !== targetH) {
            cvs.width = targetW;
            cvs.height = targetH;
          }
        }

        const rawCtx = rawOffscreen.getContext('2d', { willReadFrequently: true });
        const procCtx = procOffscreen.getContext('2d', { willReadFrequently: true });
        const dispCtx = displayCanvas.getContext('2d');
        const overCtx = overlayCanvas.getContext('2d');
        if (!rawCtx || !procCtx || !dispCtx || !overCtx) return;

        // A. 擷取原始影格（暫停時重用快取之原始幀，方便在同一幀切換 CLAHE/高斯觀察差異）
        if (!isPausedRef.current || !cachedRawImageDataRef.current) {
          rawCtx.save();
          // 使用前置鏡頭即時自拍時自動水平鏡像，讓畫面與鏡子方向一致
          const shouldMirror = !uploadedUrlRef.current && facingModeRef.current === 'user';
          if (shouldMirror) {
            rawCtx.translate(targetW, 0);
            rawCtx.scale(-1, 1);
          }
          rawCtx.drawImage(video, 0, 0, targetW, targetH);
          rawCtx.restore();
          cachedRawImageDataRef.current = rawCtx.getImageData(0, 0, targetW, targetH);
          localFrameCounter += 1;
        } else {
          rawCtx.putImageData(cachedRawImageDataRef.current, 0, 0);
        }

        const rawImageData = cachedRawImageDataRef.current;
        const cfg = configRef.current;

        // B. 手刻 Canvas 影像前處理（5x5 分離式高斯濾波 + YUV-Y 通道 8x8 CLAHE）
        const { processed, elapsedMs: preprocessMs } = preprocessorRef.current.process(
          rawImageData,
          cfg,
        );
        procCtx.putImageData(processed, 0, 0);

        // C. 合成底層顯示畫面（一般前處理畫面 或 Before/After 分割視圖）
        if (cfg.splitView) {
          const splitImg = preprocessorRef.current.composeSplitView(
            rawImageData,
            processed,
            cfg.splitRatio,
          );
          dispCtx.putImageData(splitImg, 0, 0);
        } else {
          dispCtx.putImageData(processed, 0, 0);
        }

        // D. MediaPipe Pose 骨架推論、EMA 平滑與狀態機判定
        let inferenceMs = 0;
        let preprocCoreVis = 0;
        let allVis = 0;
        let jitterPx = 0;
        let feedback = lastFeedbackRef.current;
        let smoothed = lastSmoothedRef.current;

        if (!isPausedRef.current && estimatorRef.current.isReady) {
          const infRes = estimatorRef.current.inferVideoFrame(procOffscreen);
          inferenceMs = infRes.inferenceMs;

          const emaRes = smootherRef.current.update(infRes.landmarks);
          smoothed = emaRes.smoothed;
          jitterPx = emaRes.jitterPx;
          lastSmoothedRef.current = smoothed;

          feedback = analyzerRef.current.update(smoothed);
          lastFeedbackRef.current = feedback;

          // 計算前處理後核心與全身可見度
          if (infRes.landmarks) {
            const vals = Object.values(infRes.landmarks).map((p) => p.visibility);
            allVis = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
            preprocCoreVis = BaseExercise.meanVisibility(
              infRes.landmarks,
              feedback.coreLandmarkIds,
            );
          }

          // 每 5 幀抽樣一次原始畫面（Raw）之核心關節平均可見度，供實驗面板與 CSV 對比且不拖慢主幀率
          if (!cfg.enableGaussian && !cfg.enableClahe) {
            lastRawVisRef.current = preprocCoreVis;
          } else if (localFrameCounter % 5 === 1) {
            const rawLm = estimatorRef.current.inferRawComparison(rawOffscreen);
            if (rawLm) {
              lastRawVisRef.current = BaseExercise.meanVisibility(rawLm, feedback.coreLandmarkIds);
            } else {
              lastRawVisRef.current = 0;
            }
          }
        } else if (!feedback) {
          feedback = analyzerRef.current.update(null);
          lastFeedbackRef.current = feedback;
        }

        // E. 計算滑動視窗即時 FPS
        const now = performance.now();
        const dt = (now - prevTs) / 1000;
        prevTs = now;
        if (dt > 0 && dt < 1.0) {
          fpsWindow.push(dt);
          if (fpsWindow.length > 30) fpsWindow.shift();
        }
        const avgDt =
          fpsWindow.length > 0 ? fpsWindow.reduce((a, b) => a + b, 0) / fpsWindow.length : 0;
        const fps = avgDt > 0 ? 1 / avgDt : 0;

        // F. 繪製頂層骨架 HUD 並回傳單幀結果給外層 UI
        drawOverlayHUD(overCtx, targetW, targetH, smoothed, feedback, cfg);

        if (!isPausedRef.current) {
          onFrameResultRef.current(feedback, {
            fps,
            preprocessMs,
            inferenceMs,
            preprocCoreVis,
            rawCoreVis: lastRawVisRef.current,
            allVis,
            jitterPx,
          });
        }
      };

      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }, [drawOverlayHUD]);

    // 5. Before / After 左右分割滑桿互動拖曳處理（同時支援滑鼠與觸控）
    const updateSplitFromClientX = useCallback(
      (clientX: number) => {
        const el = containerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
        onSplitRatioChange(ratio);
      },
      [onSplitRatioChange],
    );

    useEffect(() => {
      if (!isDraggingSplit) return;
      const onMove = (e: PointerEvent) => updateSplitFromClientX(e.clientX);
      const onUp = () => setIsDraggingSplit(false);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
    }, [isDraggingSplit, updateSplitFromClientX]);

    return (
      <div
        ref={containerRef}
        className="relative flex h-full w-full items-center justify-center overflow-hidden bg-slate-950 select-none"
      >
        {/* 隱藏之原始 video 擷取來源 */}
        <video ref={videoRef} className="hidden" playsInline muted />

        {/* 底層：前處理 / Before-After 分割影像 Canvas */}
        <canvas
          ref={displayCanvasRef}
          className="h-full w-full object-contain"
        />

        {/* 頂層：骨架、違規紅線與即時角度 HUD Canvas */}
        <canvas
          ref={overlayCanvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
        />

        {/* Before / After 分割線可拖曳把手 */}
        {preprocessConfig.splitView && (
          <div
            style={{ left: `${preprocessConfig.splitRatio * 100}%` }}
            onPointerDown={(e) => {
              e.preventDefault();
              setIsDraggingSplit(true);
              updateSplitFromClientX(e.clientX);
            }}
            className="absolute inset-y-0 z-20 -ml-5 flex w-10 cursor-ew-resize items-center justify-center touch-none"
            title="左右拖曳比較原始畫面與 CLAHE+高斯前處理效果"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-cyan-300 bg-slate-950/90 text-cyan-300 shadow-lg shadow-cyan-500/30 transition-transform active:scale-110">
              <MoveHorizontal className="h-5 w-5" />
            </div>
          </div>
        )}

        {/* 姿勢違規或超時低可見度浮動警示橫幅 */}
        {lastFeedbackRef.current && lastFeedbackRef.current.warnings.length > 0 && (
          <div className="pointer-events-none absolute top-14 left-1/2 z-20 w-[92%] max-w-lg -translate-x-1/2">
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-red-500/80 bg-red-950/85 px-4 py-2.5 text-center text-sm font-bold text-red-100 shadow-xl backdrop-blur-md">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span>
                {lastFeedbackRef.current.warnings.map((w) => w.messageZh).join(' ｜ ')}
              </span>
            </div>
          </div>
        )}

        {/* 相機無法開啟時之友善引導遮罩 */}
        {cameraError && !uploadedVideoUrl && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/90 p-6 text-center backdrop-blur-sm">
            <AlertTriangle className="mb-3 h-10 w-10 text-amber-400" />
            <p className="max-w-md text-sm leading-relaxed text-slate-200">{cameraError}</p>
          </div>
        )}
      </div>
    );
  },
);

CameraStage.displayName = 'CameraStage';
