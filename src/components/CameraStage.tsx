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
  CalibrationProfile,
  ExerciseFeedback,
  FacingMode,
  FrameMetrics,
  LandmarksMap,
  LuminanceHistogramData,
  PreprocessConfig,
} from '../types/fitness';
import { StanceCalibrator } from '../utils/calibration';
import { EMASmoother, OneEuroSmoother } from '../utils/geometry';
import { PoseEstimatorService } from '../utils/poseEstimator';
import { CanvasImagePreprocessor } from '../utils/preprocessing';

export interface CameraStageHandle {
  getDisplayCanvas: () => HTMLCanvasElement | null;
  getOverlayCanvas: () => HTMLCanvasElement | null;
  seekVideo: (timeSec: number) => void;
  restartVideo: () => void;
  pauseVideo: () => void;
  resetVideoToStart: () => void;
  resetMetricsCounters: () => void;
}

interface CameraStageProps {
  analyzer: BaseExercise;
  smoother: OneEuroSmoother | EMASmoother;
  preprocessConfig: PreprocessConfig;
  facingMode: FacingMode;
  isPaused: boolean;
  isDetectionActive: boolean;
  showSilhouetteGuide: boolean;
  isCalibrating: boolean;
  onCalibrationComplete: (profile: CalibrationProfile) => void;
  onCancelCalibration: () => void;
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
      showSilhouetteGuide,
      isCalibrating,
      onCalibrationComplete,
      onCancelCalibration,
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
    const calibratorRef = useRef(new StanceCalibrator(3000));

    const [cameraError, setCameraError] = useState<string | null>(null);
    const [isDraggingSplit, setIsDraggingSplit] = useState(false);
    const [videoTime, setVideoTime] = useState(0);
    const [videoDuration, setVideoDuration] = useState(0);
    const [calibRemainSec, setCalibRemainSec] = useState(0);
    const [calibProgress, setCalibProgress] = useState(0);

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
    const showSilhouetteRef = useRef(showSilhouetteGuide);
    showSilhouetteRef.current = showSilhouetteGuide;
    const isCalibratingRef = useRef(isCalibrating);
    isCalibratingRef.current = isCalibrating;
    const onCalibrationCompleteRef = useRef(onCalibrationComplete);
    onCalibrationCompleteRef.current = onCalibrationComplete;
    const lastIdleRenderKeyRef = useRef<string>('');
    const lastUsing3DRef = useRef<boolean>(false);

    useEffect(() => {
      if (isCalibrating) {
        calibratorRef.current.start();
        setCalibRemainSec(3.0);
        setCalibProgress(0);
      } else {
        calibratorRef.current.cancel();
        setCalibRemainSec(0);
        setCalibProgress(0);
      }
    }, [isCalibrating]);
    const facingModeRef = useRef(facingMode);
    facingModeRef.current = facingMode;
    const uploadedUrlRef = useRef(uploadedVideoUrl);
    uploadedUrlRef.current = uploadedVideoUrl;
    const onFrameResultRef = useRef(onFrameResult);
    onFrameResultRef.current = onFrameResult;
    const onHistogramUpdateRef = useRef(onHistogramUpdate);
    onHistogramUpdateRef.current = onHistogramUpdate;
    const onRestartVideoWithResetRef = useRef(onRestartVideoWithReset);
    onRestartVideoWithResetRef.current = onRestartVideoWithReset;

    const cachedRawImageDataRef = useRef<ImageData | null>(null);
    const lastProcessedVideoTimeRef = useRef<number>(-1);
    const lastVideoUiSyncMsRef = useRef<number>(0);
    const lastFilterTsRef = useRef<number>(0);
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
        lastProcessedVideoTimeRef.current = -1;
      },
      restartVideo: () => {
        const video = videoRef.current;
        if (!video || !uploadedUrlRef.current) return;
        video.currentTime = 0;
        setVideoTime(0);
        cachedRawImageDataRef.current = null;
        lastProcessedVideoTimeRef.current = -1;
        lastIdleRenderKeyRef.current = '';
        if (isDetectionActiveRef.current && !isPausedRef.current) {
          void video.play().catch(() => {});
        }
      },
      pauseVideo: () => {
        const video = videoRef.current;
        if (!video) return;
        video.pause();
      },
      resetVideoToStart: () => {
        const video = videoRef.current;
        if (!video || !uploadedUrlRef.current) return;
        video.pause();
        video.currentTime = 0;
        setVideoTime(0);
        cachedRawImageDataRef.current = null;
        lastProcessedVideoTimeRef.current = -1;
        lastIdleRenderKeyRef.current = '';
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
      lastProcessedVideoTimeRef.current = -1;
      setVideoTime(0);
      setVideoDuration(0);

      const setupSource = async () => {
        if (video.srcObject instanceof MediaStream) {
          video.srcObject.getTracks().forEach((t) => t.stop());
          video.srcObject = null;
        }

        if (uploadedVideoUrl) {
          video.src = uploadedVideoUrl;
          // 關閉原生 loop，改以 onEnded 手動觸發完整狀態機/濾波器重置後再重播
          video.loop = false;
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
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(splitX, 0);
          ctx.lineTo(splitX, height);
          ctx.stroke();

          ctx.font = '600 11px "Inter", "Noto Sans TC", system-ui, sans-serif';
          const leftBadge = 'RAW';
          const rightBadge = CanvasImagePreprocessor.describeMode(cfg);

          const lw = ctx.measureText(leftBadge).width + 16;
          const rw = ctx.measureText(rightBadge).width + 16;
          const lx = Math.max(8, splitX - lw - 10);
          const rx = Math.min(width - rw - 8, splitX + 10);

          ctx.fillStyle = 'rgba(10, 10, 11, 0.82)';
          ctx.beginPath();
          ctx.roundRect(lx, 12, lw, 22, 11);
          ctx.fill();
          ctx.fillStyle = '#E4E4E7';
          ctx.fillText(leftBadge, lx + 8, 27);

          ctx.fillStyle = 'rgba(10, 10, 11, 0.82)';
          ctx.beginPath();
          ctx.roundRect(rx, 12, rw, 22, 11);
          ctx.fill();
          ctx.fillStyle = '#D4FF00';
          ctx.fillText(rightBadge, rx + 8, 27);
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
              ctx.strokeStyle = '#FF453A';
              ctx.lineWidth = 4.5;
            } else if (isCore) {
              ctx.strokeStyle = '#D4FF00';
              ctx.lineWidth = 3.2;
            } else {
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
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
            ctx.arc(pt.x, pt.y, isCore ? 5.5 : 3.0, 0, Math.PI * 2);
            ctx.fillStyle = isCore ? '#FFFFFF' : 'rgba(255, 255, 255, 0.72)';
            ctx.fill();
            if (isCore) {
              ctx.lineWidth = 2;
              ctx.strokeStyle = '#0A0A0B';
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
              ctx.font = '700 15px "Barlow Condensed", system-ui, sans-serif';
              const tw = ctx.measureText(label).width;
              const bx = Math.min(width - tw - 16, Math.max(6, vPt.x + 12));
              const by = Math.max(22, vPt.y - 10);

              ctx.fillStyle = 'rgba(10, 10, 11, 0.84)';
              ctx.beginPath();
              ctx.roundRect(bx - 6, by - 15, tw + 12, 21, 8);
              ctx.fill();
              ctx.fillStyle = '#D4FF00';
              ctx.fillText(label, bx, by);
              ctx.restore();
            }
          }
        }

        const sideLabel = feedback.activeSide === 'left' ? '左側追蹤' : '右側追蹤';
        let debugText = `${sideLabel} · 偵測正常`;
        let dotColor = '#D4FF00';
        let badgeTextColor = '#E4E4E7';

        if (!isDetectionActiveRef.current) {
          debugText = '等待開始訓練';
          dotColor = '#A1A1AA';
          badgeTextColor = '#A1A1AA';
        } else if (feedback.missingJoints.length > 0) {
          const shown = feedback.missingJoints
            .slice(0, 2)
            .map((m) => `${m.nameZh} (${m.visibility.toFixed(2)})`)
            .join('、');
          const extra =
            feedback.missingJoints.length > 2 ? ` +${feedback.missingJoints.length - 2}` : '';
          if (feedback.lowVisFrames <= MAX_MISSING_FRAMES) {
            debugText = `${sideLabel} · 請完整入鏡：${shown}${extra}`;
            dotColor = '#FBBF24';
            badgeTextColor = '#FDE68A';
          } else {
            debugText = `${sideLabel} · 未偵測到：${shown}${extra}`;
            dotColor = '#FF453A';
            badgeTextColor = '#FCA5A5';
          }
        }

        ctx.save();
        ctx.font = '600 11px "Inter", "Noto Sans TC", system-ui, sans-serif';
        const dw = Math.min(width - 20, ctx.measureText(debugText).width + 28);
        const dx = 12;
        const dy = 12;
        ctx.fillStyle = 'rgba(10, 10, 11, 0.78)';
        ctx.beginPath();
        ctx.roundRect(dx, dy, dw, 24, 12);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(dx + 11, dy + 12, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = dotColor;
        ctx.fill();
        ctx.fillStyle = badgeTextColor;
        ctx.fillText(debugText, dx + 20, dy + 16);
        ctx.restore();

        // 標準站位輪廓線引導（Silhouette Overlay）：於 IDLE 預備、校準中或低可見度時顯示
        const shouldDrawGuide =
          showSilhouetteRef.current &&
          isDetectionActiveRef.current &&
          (isCalibratingRef.current ||
            feedback.stage === 'IDLE' ||
            feedback.missingJoints.length > 0);

        if (shouldDrawGuide) {
          ctx.save();
          const cx = width * 0.5;
          const isFullBody = feedback.exerciseKey === 'squat' || isCalibratingRef.current;
          const boxW = isFullBody ? width * 0.34 : width * 0.42;
          const boxTop = isFullBody ? height * 0.08 : height * 0.14;
          const boxH = isFullBody ? height * 0.84 : height * 0.72;
          const bx = cx - boxW / 2;

          ctx.strokeStyle = isCalibratingRef.current
            ? 'rgba(212, 255, 0, 0.75)'
            : 'rgba(212, 255, 0, 0.38)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([7, 6]);
          ctx.beginPath();
          ctx.roundRect(bx, boxTop, boxW, boxH, 18);
          ctx.stroke();

          // 簡易人體頭部與肩線參考輪廓
          ctx.setLineDash([4, 4]);
          const headR = Math.min(width, height) * 0.055;
          const headY = boxTop + headR * 1.9;
          ctx.beginPath();
          ctx.arc(cx, headY, headR, 0, Math.PI * 2);
          ctx.stroke();

          // 肩線參考
          const shoulderY = headY + headR * 1.6;
          ctx.beginPath();
          ctx.moveTo(cx - boxW * 0.28, shoulderY);
          ctx.lineTo(cx + boxW * 0.28, shoulderY);
          ctx.stroke();

          // 底部拍攝視角引導文字
          const guideMsg = isCalibratingRef.current
            ? '請自然站直、雙手放鬆垂放（3 秒動態校準）'
            : isFullBody
              ? '標準站位框 · 建議側面 45°~90° 拍攝全身'
              : '標準站位框 · 半身入鏡即可（預留手臂活動空間）';

          ctx.setLineDash([]);
          ctx.font = '600 11px "Inter", "Noto Sans TC", system-ui, sans-serif';
          const gw = ctx.measureText(guideMsg).width + 20;
          const gy = Math.min(height - 32, boxTop + boxH - 26);
          ctx.fillStyle = 'rgba(10, 10, 11, 0.76)';
          ctx.beginPath();
          ctx.roundRect(cx - gw / 2, gy, gw, 22, 11);
          ctx.fill();
          ctx.fillStyle = '#D4FF00';
          ctx.fillText(guideMsg, cx - gw / 2 + 10, gy + 15);
          ctx.restore();
        }
      },
      [],
    );

    // 4. 核心即時影像前處理 + 姿態估測主迴圈（非偵測狀態下停止 rAF 迴圈）
    useEffect(() => {
      if (!isDetectionActive) {
        return;
      }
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

        // 依最長邊等比例縮放至 PROCESS_TARGET_WIDTH (640px)，避免直向 9:16 影片高度暴增導致 3 倍像素運算卡頓
        const maxDim = Math.max(video.videoWidth, video.videoHeight);
        const scale = maxDim > PROCESS_TARGET_WIDTH ? PROCESS_TARGET_WIDTH / maxDim : 1;
        const targetW = Math.max(180, Math.round(video.videoWidth * scale));
        const targetH = Math.max(180, Math.round(video.videoHeight * scale));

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
        const isVideoSource = Boolean(uploadedUrlRef.current);

        // 本地影片影格去重：若瀏覽器尚未解碼出下一張新影格，跳過重複前處理、MediaPipe 與狀態機計數
        if (isActiveRunning && isVideoSource) {
          if (video.paused || video.ended) {
            return;
          }
          const curTime = video.currentTime;
          if (
            lastProcessedVideoTimeRef.current >= 0 &&
            Math.abs(curTime - lastProcessedVideoTimeRef.current) < 1e-4
          ) {
            return;
          }
          lastProcessedVideoTimeRef.current = curTime;
        }

        // A. 擷取原始影格
        if (isActiveRunning || !cachedRawImageDataRef.current) {
          rawCtx.save();
          const shouldMirror = !isVideoSource && facingModeRef.current === 'user';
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

        const now = performance.now();
        if (isVideoSource && now - lastVideoUiSyncMsRef.current >= 250) {
          lastVideoUiSyncMsRef.current = now;
          setVideoTime(video.currentTime || 0);
          if (Number.isFinite(video.duration)) {
            setVideoDuration(video.duration);
          }
        }

        const rawImageData = cachedRawImageDataRef.current;
        const cfg = configRef.current;

        // 暫停或規格視窗開啟時，若設定與畫面皆未變動則跳過重複前處理與渲染（避免空轉吃滿 CPU）
        const idleKey = `${localFrameCounter}|${cfg.enableGaussian}|${cfg.enableClahe}|${cfg.claheClipLimit}|${cfg.splitView}|${cfg.splitRatio.toFixed(3)}|${showSilhouetteRef.current}|${isDetectionActiveRef.current}|${isCalibratingRef.current}`;
        if (!isActiveRunning && lastIdleRenderKeyRef.current === idleKey) {
          return;
        }
        lastIdleRenderKeyRef.current = idleKey;

        // 計算滑動視窗即時 FPS 與自適應降頻狀態（低於 18 FPS 時降低次要工作負載）
        const dt = (now - prevTs) / 1000;
        prevTs = now;
        if (dt > 0 && dt < 1.0) {
          fpsWindow.push(dt);
          if (fpsWindow.length > 30) fpsWindow.shift();
        }
        const avgDt =
          fpsWindow.length > 0 ? fpsWindow.reduce((a, b) => a + b, 0) / fpsWindow.length : 0;
        const fps = avgDt > 0 ? 1 / avgDt : 0;
        const adaptiveThrottleActive = fpsWindow.length >= 10 && fps > 0 && fps < 18;

        // B. 手刻 Canvas 影像前處理（5x5 分離式高斯濾波 + YUV-Y 通道 8x8 CLAHE，Zero-GC 緩衝複用）
        const { processed, elapsedMs: preprocessMs } = preprocessorRef.current.process(
          rawImageData,
          cfg,
        );
        procCtx.putImageData(processed, 0, 0);

        // 依自適應負載決定直方圖更新頻率（正常每 3 幀；低 FPS 降頻時每 10 幀）
        const histStride = adaptiveThrottleActive ? 10 : 3;
        if (
          onHistogramUpdateRef.current &&
          (!isActiveRunning || localFrameCounter % histStride === 0)
        ) {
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

        // D. MediaPipe Pose 3D/2D 骨架推論、One Euro 自適應平滑與狀態機判定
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
          lastUsing3DRef.current = infRes.hasWorldLandmarks;

          const monoTimestampMs = Math.max(lastFilterTsRef.current + 1, now);
          lastFilterTsRef.current = monoTimestampMs;
          const emaRes = smootherRef.current.update(infRes.landmarks, monoTimestampMs);
          smoothed = emaRes.smoothed;
          jitterPx = emaRes.jitterPx;
          rawJitterPx = emaRes.rawJitterPx;
          lastSmoothedRef.current = smoothed;

          // 若處於 3 秒自然站立動態校準中，採樣體型與基準角，不推進計數
          if (isCalibratingRef.current && calibratorRef.current.isRunning) {
            const cRes = calibratorRef.current.sample(smoothed);
            setCalibProgress(cRes.progress);
            setCalibRemainSec(cRes.remainingSec);
            if (cRes.profile) {
              onCalibrationCompleteRef.current(cRes.profile);
            }
          }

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

          // 降低雙推論抽樣頻率（每 15 幀；低 FPS 時每 30 幀），避免同步 IMAGE 推論造成影片卡頓
          const rawCompareStride = adaptiveThrottleActive ? 30 : 15;
          if (!cfg.enableGaussian && !cfg.enableClahe) {
            lastRawVisRef.current = preprocCoreVis;
          } else if (localFrameCounter % rawCompareStride === 1) {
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
            using3DWorld: lastUsing3DRef.current,
            adaptiveThrottleActive,
          });
        }
      };

      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }, [drawOverlayHUD, isDetectionActive]);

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
        className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0A0A0B] select-none"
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
          onSeeked={() => {
            cachedRawImageDataRef.current = null;
            lastProcessedVideoTimeRef.current = -1;
            lastIdleRenderKeyRef.current = '';
          }}
          onEnded={() => {
            if (uploadedUrlRef.current && isDetectionActiveRef.current && !isPausedRef.current) {
              onRestartVideoWithResetRef.current();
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
            title="左右拖曳比較原始畫面與前處理效果"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#D4FF00] text-[#0A0A0B] shadow-lg transition-transform active:scale-110">
              <MoveHorizontal className="h-5 w-5" />
            </div>
          </div>
        )}

        {/* 3 秒自然站立動態體型校準倒數浮層 */}
        {isCalibrating && (
          <div className="absolute top-14 left-1/2 z-30 w-[90%] max-w-sm -translate-x-1/2 rounded-2xl border border-[#D4FF00]/60 bg-[#141416]/95 px-4 py-3 text-center shadow-2xl backdrop-blur-md">
            <div className="flex items-center justify-between text-xs font-bold text-[#D4FF00]">
              <span>3 秒體型與基準角動態校準中</span>
              <span className="font-mono">{calibRemainSec.toFixed(1)}s</span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-300">
              請自然站直、雙手放鬆垂放，系統正在量測您的股脛比例與鏡頭傾角...
            </p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                style={{ width: `${Math.round(calibProgress * 100)}%` }}
                className="h-full rounded-full bg-[#D4FF00] transition-all duration-75"
              />
            </div>
            <button
              type="button"
              onClick={onCancelCalibration}
              className="mt-2 text-[11px] text-zinc-400 hover:text-white"
            >
              取消校準
            </button>
          </div>
        )}

        {/* 姿勢違規或超時低可見度浮動警示橫幅 */}
        {isDetectionActive && !isCalibrating && lastFeedbackRef.current && lastFeedbackRef.current.warnings.length > 0 && (
          <div className="pointer-events-none absolute top-14 left-1/2 z-20 w-[92%] max-w-lg -translate-x-1/2">
            <div className="flex items-center justify-center gap-2.5 rounded-full bg-[#141416]/92 px-5 py-2.5 text-center text-sm font-semibold text-white shadow-2xl backdrop-blur-md">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#FF453A]" />
              <span>{lastFeedbackRef.current.warnings[0].messageZh}</span>
            </div>
          </div>
        )}

        {/* 本地影片播放進度與倍速控制列 */}
        {uploadedVideoUrl && (
          <div className="absolute right-3 bottom-36 left-3 z-20 rounded-2xl bg-[#141416]/90 px-3.5 py-2.5 backdrop-blur-md lg:bottom-3">
            <div className="flex items-center gap-2.5 text-xs">
              <button
                type="button"
                onClick={onTogglePause}
                title={isPaused ? '繼續播放' : '暫停'}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#D4FF00] text-[#0A0A0B]"
              >
                {isPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5" />}
              </button>

              <button
                type="button"
                onClick={onRestartVideoWithReset}
                title="從頭重播並重置動作紀錄"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1C1C1F] text-zinc-200 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>

              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="flex items-center gap-1 truncate text-zinc-300">
                    <Film className="h-3 w-3 shrink-0 text-[#D4FF00]" />
                    <span className="truncate">{uploadedVideoName || '本地測試影片'}</span>
                  </span>
                  <span className="shrink-0 font-display text-xs text-zinc-300">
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
                  className="h-1.5 w-full cursor-pointer accent-[#D4FF00]"
                />
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {[0.5, 1, 1.5].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onChangePlaybackRate(rate)}
                    className={`rounded-full px-2 py-1 font-display text-xs font-bold transition ${
                      videoPlaybackRate === rate
                        ? 'bg-[#D4FF00] text-[#0A0A0B]'
                        : 'bg-[#1C1C1F] text-zinc-400 hover:text-white'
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
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0A0A0B]/92 p-6 text-center backdrop-blur-sm">
            <AlertTriangle className="mb-3 h-10 w-10 text-[#FF453A]" />
            <p className="max-w-md text-sm leading-relaxed text-zinc-300">{cameraError}</p>
          </div>
        )}
      </div>
    );
  },
);

CameraStage.displayName = 'CameraStage';
