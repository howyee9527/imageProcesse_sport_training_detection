/**
 * 相機與雙層 Canvas 渲染舞台元件（CameraStage）。
 *
 * 負責：
 * 1. 管理 WebRTC 相機串流（支援前/後鏡頭切換）與本地測試影片播放（含進度條、倍速、跳轉與重播控制）。
 * 2. 支援「動作開始偵測前標準規格說明」啟動閘（isDetectionActive）：規格視窗開啟期間暫停影片與計數。
 * 3. 逐幀 requestAnimationFrame 管線：
 *    - 擷取影格（前置自拍鏡頭自動水平鏡像）
 *    - 手刻 5x5 高斯濾波 + YUV-Y 通道 8x8 CLAHE 影像前處理
 *    - Before / After 左右滑動分割對比畫面合成
 *    - MediaPipe Pose 骨架推論 + 定時 Raw 原始影像對照推論
 *    - EMA 濾波（同步計算濾波前/後抖動度與低信心幀比例）+ 動作狀態機判定（含本地影片時間戳）。
 */

import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  AlertTriangle,
  Film,
  MoveHorizontal,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import {
  LOW_CONFIDENCE_THRESHOLD,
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
  LuminanceHistogramData,
  PreprocessConfig,
} from '../types/fitness';
import { EMASmoother } from '../utils/geometry';
import { PoseEstimatorService } from '../utils/poseEstimator';
import { CanvasImagePreprocessor } from '../utils/preprocessing';

export interface CameraStageHandle {
  getDisplayCanvas: () => HTMLCanvasElement | null;
  getOverlayCanvas: () => HTMLCanvasElement | null;
  seekVideo: (timeSec: number) => void;
  restartVideo: () => void;
  resetMetricsCounters: () => void;
}

interface CameraStageProps {
  analyzer: BaseExercise;
  smoother: EMASmoother;
  preprocessConfig: PreprocessConfig;
  facingMode: FacingMode;
  isPaused: boolean;
  isDetectionActive: boolean;
  uploadedVideoUrl: string | null;
  uploadedVideoName: string | null;
  videoPlaybackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  onTogglePause: () => void;
  onRestartVideoWithReset: () => void;
  onSplitRatioChange: (ratio: number) => void;
  onFrameResult: (feedback: ExerciseFeedback, metrics: FrameMetrics) => void;
  onHistogramUpdate?: (histogram: LuminanceHistogramData) => void;
  onModelStatusChange: (status: 'loading' | 'ready' | 'error', message?: string) => void;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CameraStage = React.forwardRef<CameraStageHandle, CameraStageProps>(
  (
    {
      analyzer,
      smoother,
      preprocessConfig,
      facingMode,
      isPaused,
      isDetectionActive,
      uploadedVideoUrl,
      uploadedVideoName,
      videoPlaybackRate,
      onChangePlaybackRate,
      onTogglePause,
      onRestartVideoWithReset,
      onSplitRatioChange,
      onFrameResult,
      onHistogramUpdate,
      onModelStatusChange,
    },
    ref,
  ) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);

    const rawOffscreenRef = useRef<HTMLCanvasElement | null>(null);
    const procOffscreenRef = useRef<HTMLCanvasElement | null>(null);

    const preprocessorRef = useRef(new CanvasImagePreprocessor());
    const estimatorRef = useRef(new PoseEstimatorService());

    const [cameraError, setCameraError] = useState<string | null>(null);
    const [isDraggingSplit, setIsDraggingSplit] = useState(false);
    const [videoTime, setVideoTime] = useState(0);
    const [videoDuration, setVideoDuration] = useState(0);

    const configRef = useRef(preprocessConfig);
    configRef.current = preprocessConfig;
    const analyzerRef = useRef(analyzer);
    analyzerRef.current = analyzer;
    const smootherRef = useRef(smoother);
    smootherRef.current = smoother;
    const isPausedRef = useRef(isPaused);
    isPausedRef.current = isPaused;
    const isDetectionActiveRef = useRef(isDetectionActive);
    isDetectionActiveRef.current = isDetectionActive;
    const facingModeRef = useRef(facingMode);
    facingModeRef.current = facingMode;
    const uploadedUrlRef = useRef(uploadedVideoUrl);
    uploadedUrlRef.current = uploadedVideoUrl;
    const onFrameResultRef = useRef(onFrameResult);
    onFrameResultRef.current = onFrameResult;
    const onHistogramUpdateRef = useRef(onHistogramUpdate);
    onHistogramUpdateRef.current = onHistogramUpdate;

    const cachedRawImageDataRef = useRef<ImageData | null>(null);
    const lastFeedbackRef = useRef<ExerciseFeedback | null>(null);
    const lastSmoothedRef = useRef<LandmarksMap | null>(null);
    const lastRawVisRef = useRef<number>(0);

    // SDD 4.4 低信心幀比例（coreVis < 0.6）統計計數器
    const totalEvalFramesRef = useRef<number>(0);
    const lowConfFramesRef = useRef<number>(0);

    const resetMetricsCounters = useCallback(() => {
      totalEvalFramesRef.current = 0;
      lowConfFramesRef.current = 0;
      lastFeedbackRef.current = null;
      lastSmoothedRef.current = null;
    }, []);

    useImperativeHandle(ref, () => ({
      getDisplayCanvas: () => displayCanvasRef.current,
      getOverlayCanvas: () => overlayCanvasRef.current,
      seekVideo: (timeSec: number) => {
        const video = videoRef.current;
        if (!video || !uploadedUrlRef.current) return;
        const clamped = Math.max(0, Math.min(video.duration || timeSec, timeSec));
        video.currentTime = clamped;
        setVideoTime(clamped);
        cachedRawImageDataRef.current = null;
      },
      restartVideo: () => {
        const video = videoRef.current;
        if (!video || !uploadedUrlRef.current) return;
        video.currentTime = 0;
        setVideoTime(0);
        cachedRawImageDataRef.current = null;
        if (isDetectionActiveRef.current && !isPausedRef.current) {
          void video.play().catch(() => {});
        }
      },
      resetMetricsCounters,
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

    // 2. 管理相機串流或上傳之本地測試影片
    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;

      let activeStream: MediaStream | null = null;
      let cancelled = false;
      setCameraError(null);
      cachedRawImageDataRef.current = null;
      setVideoTime(0);
      setVideoDuration(0);

      const setupSource = async () => {
        if (video.srcObject instanceof MediaStream) {
          video.srcObject.getTracks().forEach((t) => t.stop());
          video.srcObject = null;
        }

        if (uploadedVideoUrl) {
          video.src = uploadedVideoUrl;
          video.loop = true;
          video.muted = true;
          video.playsInline = true;
          video.playbackRate = videoPlaybackRate;
          if (isDetectionActiveRef.current && !isPausedRef.current) {
            try {
              await video.play();
            } catch {
              // 等待使用者互動播放
            }
          } else {
            video.pause();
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
    }, [facingMode, uploadedVideoUrl]); // eslint-disable-line react-hooks/exhaustive-deps

    // 同步本地測試影片之播放/暫停狀態（規格視窗開啟時自動暫停影片，開始偵測後自動播放）
    useEffect(() => {
      const video = videoRef.current;
      if (!video || !uploadedVideoUrl) return;
      video.playbackRate = videoPlaybackRate;
      if (isPaused || !isDetectionActive) {
        video.pause();
      } else {
        void video.play().catch(() => {});
      }
    }, [isPaused, isDetectionActive, uploadedVideoUrl, videoPlaybackRate]);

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

        if (cfg.splitView) {
          const splitX = Math.round(width * cfg.splitRatio);
          ctx.save();
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(splitX, 0);
          ctx.lineTo(splitX, height);
          ctx.stroke();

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

        const sideLabel = feedback.activeSide === 'left' ? 'Side: L（左側）' : 'Side: R（右側）';
        let debugText = `${sideLabel} | 必要關節正常`;
        let badgeStroke = 'rgba(52, 211, 153, 0.55)';
        let badgeTextColor = '#6ee7b7';

        if (!isDetectionActiveRef.current) {
          debugText = `${sideLabel} | 等待確認標準動作規格後開始偵測`;
          badgeStroke = 'rgba(34, 211, 238, 0.65)';
          badgeTextColor = '#67e8f9';
        } else if (feedback.missingJoints.length > 0) {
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

        const isActiveRunning = !isPausedRef.current && isDetectionActiveRef.current;

        // A. 擷取原始影格
        if (isActiveRunning || !cachedRawImageDataRef.current) {
          rawCtx.save();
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

        if (uploadedUrlRef.current && localFrameCounter % 5 === 0) {
          setVideoTime(video.currentTime || 0);
          if (Number.isFinite(video.duration)) {
            setVideoDuration(video.duration);
          }
        }

        const rawImageData = cachedRawImageDataRef.current;
        const cfg = configRef.current;

        // B. 手刻 Canvas 影像前處理（5x5 分離式高斯濾波 + YUV-Y 通道 8x8 CLAHE）
        const { processed, elapsedMs: preprocessMs } = preprocessorRef.current.process(
          rawImageData,
          cfg,
        );
        procCtx.putImageData(processed, 0, 0);

        // 每 3 幀或暫停狀態下更新即時亮度直方圖（讓單幀切換 CLAHE 時直方圖也能即時變化）
        if (onHistogramUpdateRef.current && (!isActiveRunning || localFrameCounter % 3 === 0)) {
          const hist = CanvasImagePreprocessor.computeLuminanceHistograms(rawImageData, processed);
          onHistogramUpdateRef.current(hist);
        }

        // C. 合成底層顯示畫面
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
        let rawJitterPx = 0;
        let feedback = lastFeedbackRef.current;
        let smoothed = lastSmoothedRef.current;

        if (isActiveRunning && estimatorRef.current.isReady) {
          const infRes = estimatorRef.current.inferVideoFrame(procOffscreen);
          inferenceMs = infRes.inferenceMs;

          const emaRes = smootherRef.current.update(infRes.landmarks);
          smoothed = emaRes.smoothed;
          jitterPx = emaRes.jitterPx;
          rawJitterPx = emaRes.rawJitterPx;
          lastSmoothedRef.current = smoothed;

          const videoTimeSec = uploadedUrlRef.current ? video.currentTime : null;
          feedback = analyzerRef.current.update(smoothed, videoTimeSec);
          lastFeedbackRef.current = feedback;

          if (infRes.landmarks) {
            const vals = Object.values(infRes.landmarks).map((p) => p.visibility);
            allVis = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
            preprocCoreVis = BaseExercise.meanVisibility(
              infRes.landmarks,
              feedback.coreLandmarkIds,
            );
          }

          totalEvalFramesRef.current += 1;
          if (preprocCoreVis < LOW_CONFIDENCE_THRESHOLD) {
            lowConfFramesRef.current += 1;
          }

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
          feedback = analyzerRef.current.update(null, null);
          lastFeedbackRef.current = feedback;
        }

        const lowConfRatioPct =
          totalEvalFramesRef.current > 0
            ? (lowConfFramesRef.current / totalEvalFramesRef.current) * 100
            : 0;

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

        // F. 繪製頂層骨架 HUD 並回傳單幀結果
        drawOverlayHUD(overCtx, targetW, targetH, smoothed, feedback, cfg);

        if (isActiveRunning) {
          onFrameResultRef.current(feedback, {
            fps,
            preprocessMs,
            inferenceMs,
            preprocCoreVis,
            rawCoreVis: lastRawVisRef.current,
            allVis,
            rawJitterPx,
            jitterPx,
            lowConfRatioPct,
          });
        }
      };

      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }, [drawOverlayHUD]);

    // 5. Before / After 左右分割滑桿互動拖曳處理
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
        <video
          ref={videoRef}
          className="hidden"
          playsInline
          muted
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration)) {
              setVideoDuration(v.duration);
            }
          }}
        />

        <canvas ref={displayCanvasRef} className="h-full w-full object-contain" />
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
        {isDetectionActive && lastFeedbackRef.current && lastFeedbackRef.current.warnings.length > 0 && (
          <div className="pointer-events-none absolute top-14 left-1/2 z-20 w-[92%] max-w-lg -translate-x-1/2">
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-red-500/80 bg-red-950/85 px-4 py-2.5 text-center text-sm font-bold text-red-100 shadow-xl backdrop-blur-md">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{lastFeedbackRef.current.warnings[0].messageZh}</span>
            </div>
          </div>
        )}

        {/* 本地影片播放進度與倍速控制列 */}
        {uploadedVideoUrl && (
          <div className="absolute right-3 bottom-36 left-3 z-20 rounded-2xl border border-slate-700/80 bg-slate-950/85 px-3 py-2 backdrop-blur-md lg:bottom-3">
            <div className="flex items-center gap-2.5 text-xs">
              <button
                type="button"
                onClick={onTogglePause}
                title={isPaused ? '繼續播放' : '暫停'}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cyan-400 text-slate-950"
              >
                {isPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5" />}
              </button>

              <button
                type="button"
                onClick={onRestartVideoWithReset}
                title="從頭重播並重置動作紀錄"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-400/60"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>

              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="flex items-center gap-1 truncate text-amber-300">
                    <Film className="h-3 w-3 shrink-0" />
                    <span className="truncate">{uploadedVideoName || '本地測試影片'}</span>
                  </span>
                  <span className="shrink-0 font-mono text-slate-300">
                    {formatSec(videoTime)} / {formatSec(videoDuration)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={videoDuration || 1}
                  step={0.1}
                  value={Math.min(videoTime, videoDuration || 1)}
                  onChange={(e) => {
                    const nextT = Number(e.target.value);
                    const v = videoRef.current;
                    if (v) {
                      v.currentTime = nextT;
                      setVideoTime(nextT);
                      cachedRawImageDataRef.current = null;
                    }
                  }}
                  className="h-1.5 w-full cursor-pointer accent-cyan-400"
                />
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {[0.5, 1, 1.5].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onChangePlaybackRate(rate)}
                    className={`rounded-md px-1.5 py-1 font-mono text-[10px] font-bold transition ${
                      videoPlaybackRate === rate
                        ? 'bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-400/60'
                        : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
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
