/**
 * AI 居家健身教練 Web PWA 主應用容器（App.tsx）。
 *
 * 整合：
 * 1. 雙動作狀態機（深蹲 SquatAnalyzer / 二頭肌彎舉 BicepCurlAnalyzer）與 EMA 平滑濾波器生命週期管理
 * 2. 手機端全螢幕 App 介面（< 1024px）與電腦雙欄實驗投影儀表板（>= 1024px）RWD 無縫切換
 * 3. Web Speech API 中文語音教練自動計數與糾正播報
 * 4. 完整保留原版鍵盤快捷鍵（1, 2, P, C, G, V, S, L, R, Space）
 * 5. 一鍵匯出 CSV 實驗記錄與 PNG 骨架對比截圖下載。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { CameraStage, type CameraStageHandle } from './components/CameraStage';
import { DesktopDashboard } from './components/DesktopDashboard';
import { MobileOverlayHUD } from './components/MobileOverlayHUD';
import {
  CLAHE_CLIP_LIMIT_DEFAULT,
  CLAHE_TILE_GRID_SIZE,
  DEFAULT_ENABLE_CLAHE,
  DEFAULT_ENABLE_GAUSSIAN,
  EMA_ALPHA,
  MAX_MISSING_FRAMES,
  MIN_LANDMARK_VISIBILITY,
  SQUAT_LEFT_IDS,
} from './config/constants';
import { BicepCurlAnalyzer } from './exercises/bicepCurl';
import { SquatAnalyzer } from './exercises/squat';
import type {
  AnglePoint,
  CsvLogRecord,
  ExerciseFeedback,
  ExerciseKey,
  FacingMode,
  FrameMetrics,
  PreprocessConfig,
  SideMode,
} from './types/fitness';
import { downloadSnapshotPng, exportExperimentCsv } from './utils/exporter';
import { EMASmoother } from './utils/geometry';
import { CanvasImagePreprocessor } from './utils/preprocessing';
import { SpeechCoach } from './utils/speechCoach';

const INITIAL_FEEDBACK: ExerciseFeedback = {
  exerciseKey: 'squat',
  exerciseNameZh: '深蹲',
  repCount: 0,
  stage: 'IDLE',
  primaryAngle: null,
  secondaryAngle: null,
  progress: 0,
  isFormValid: true,
  warnings: [],
  activeSide: 'left',
  coreLandmarkIds: SQUAT_LEFT_IDS,
  faultSegments: [],
  missingJoints: [],
  lowVisFrames: 0,
};

const INITIAL_METRICS: FrameMetrics = {
  fps: 0,
  preprocessMs: 0,
  inferenceMs: 0,
  preprocCoreVis: 0,
  rawCoreVis: 0,
  allVis: 0,
  jitterPx: 0,
};

export const App: React.FC = () => {
  const stageRef = useRef<CameraStageHandle | null>(null);
  const speechRef = useRef(new SpeechCoach());

  const analyzers = useMemo(
    () => ({
      squat: new SquatAnalyzer('auto'),
      curl: new BicepCurlAnalyzer('auto'),
    }),
    [],
  );

  const smoother = useMemo(
    () => new EMASmoother(EMA_ALPHA, MIN_LANDMARK_VISIBILITY, MAX_MISSING_FRAMES),
    [],
  );

  const [exerciseKey, setExerciseKey] = useState<ExerciseKey>('squat');
  const [sideMode, setSideMode] = useState<SideMode>('auto');
  const [facingMode, setFacingMode] = useState<FacingMode>('user');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelMessage, setModelMessage] = useState<string>('正在載入姿態估測引擎...');

  const [preprocessConfig, setPreprocessConfig] = useState<PreprocessConfig>({
    enableGaussian: DEFAULT_ENABLE_GAUSSIAN,
    enableClahe: DEFAULT_ENABLE_CLAHE,
    claheClipLimit: CLAHE_CLIP_LIMIT_DEFAULT,
    claheGridSize: CLAHE_TILE_GRID_SIZE,
    splitView: false,
    splitRatio: 0.5,
  });

  const [feedback, setFeedback] = useState<ExerciseFeedback>(INITIAL_FEEDBACK);
  const [metrics, setMetrics] = useState<FrameMetrics>(INITIAL_METRICS);
  const [angleHistory, setAngleHistory] = useState<AnglePoint[]>([]);

  // CSV 實驗記錄狀態
  const [isLogging, setIsLogging] = useState(false);
  const [loggedCount, setLoggedCount] = useState(0);
  const isLoggingRef = useRef(false);
  isLoggingRef.current = isLogging;
  const csvRecordsRef = useRef<CsvLogRecord[]>([]);
  const frameIndexRef = useRef(0);
  const prevRepCountRef = useRef(0);
  const uiThrottleCounterRef = useRef(0);

  const activeAnalyzer = analyzers[exerciseKey];
  const preprocessConfigRef = useRef(preprocessConfig);
  preprocessConfigRef.current = preprocessConfig;

  const handleModelStatusChange = useCallback(
    (status: 'loading' | 'ready' | 'error', msg?: string) => {
      setModelStatus(status);
      if (msg) setModelMessage(msg);
    },
    [],
  );

  // 切換健身動作模式
  const handleSelectExercise = useCallback(
    (nextKey: ExerciseKey) => {
      speechRef.current.unlock();
      setExerciseKey((prev) => {
        if (prev === nextKey) return prev;
        const target = analyzers[nextKey];
        target.reset();
        smoother.reset();
        prevRepCountRef.current = 0;
        setAngleHistory([]);
        speechRef.current.announceModeSwitch(target.exerciseNameZh);
        return nextKey;
      });
    },
    [analyzers, smoother],
  );

  const handleChangeSideMode = useCallback(
    (mode: SideMode) => {
      setSideMode(mode);
      analyzers.squat.setSideMode(mode);
      analyzers.curl.setSideMode(mode);
    },
    [analyzers],
  );

  const handleReset = useCallback(() => {
    activeAnalyzer.reset();
    smoother.reset();
    prevRepCountRef.current = 0;
    setAngleHistory([]);
  }, [activeAnalyzer, smoother]);

  const handleToggleGaussian = useCallback(() => {
    setPreprocessConfig((prev) => ({ ...prev, enableGaussian: !prev.enableGaussian }));
  }, []);

  const handleToggleClahe = useCallback(() => {
    setPreprocessConfig((prev) => ({ ...prev, enableClahe: !prev.enableClahe }));
  }, []);

  const handleToggleAllPreprocess = useCallback(() => {
    setPreprocessConfig((prev) => {
      const anyOn = prev.enableGaussian || prev.enableClahe;
      return {
        ...prev,
        enableGaussian: !anyOn,
        enableClahe: !anyOn,
      };
    });
  }, []);

  const handleToggleSplitView = useCallback(() => {
    setPreprocessConfig((prev) => ({ ...prev, splitView: !prev.splitView }));
  }, []);

  const handleSplitRatioChange = useCallback((ratio: number) => {
    setPreprocessConfig((prev) => ({ ...prev, splitRatio: ratio }));
  }, []);

  const handleChangeClipLimit = useCallback((val: number) => {
    setPreprocessConfig((prev) => ({ ...prev, claheClipLimit: val }));
  }, []);

  const handleToggleVoice = useCallback(() => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      speechRef.current.enabled = next;
      if (next) speechRef.current.unlock();
      return next;
    });
  }, []);

  const handleToggleCameraFacing = useCallback(() => {
    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
  }, []);

  const handleTogglePause = useCallback(() => {
    setIsPaused((prev) => !prev);
  }, []);

  // 一鍵下載骨架對比截圖 (.png)
  const handleSnapshot = useCallback(() => {
    const disp = stageRef.current?.getDisplayCanvas();
    const over = stageRef.current?.getOverlayCanvas();
    if (!disp || !over) return;
    const modeDesc = CanvasImagePreprocessor.describeMode(preprocessConfigRef.current);
    const label = `${activeAnalyzer.exerciseNameZh} | ${modeDesc} | ${feedback.repCount} 次`;
    downloadSnapshotPng(disp, over, label);
  }, [activeAnalyzer.exerciseNameZh, feedback.repCount]);

  // 開始 / 停止並匯出 CSV 實驗數據
  const handleToggleLogging = useCallback(() => {
    if (!isLoggingRef.current) {
      csvRecordsRef.current = [];
      setLoggedCount(0);
      setIsLogging(true);
    } else {
      setIsLogging(false);
      if (csvRecordsRef.current.length > 0) {
        const modeDesc = CanvasImagePreprocessor.describeMode(preprocessConfigRef.current);
        exportExperimentCsv(csvRecordsRef.current, `${exerciseKey}_${modeDesc}`);
      }
    }
  }, [exerciseKey]);

  const handleUploadVideo = useCallback(
    (file: File) => {
      setUploadedVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(file);
      });
      setIsPaused(false);
      handleReset();
    },
    [handleReset],
  );

  const handleUseLiveCamera = useCallback(() => {
    setUploadedVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setIsPaused(false);
    handleReset();
  }, [handleReset]);

  // 逐幀回呼：觸發中文語音播報、記錄 CSV 與節流更新 React 儀表板狀態
  const handleFrameResult = useCallback(
    (nextFeedback: ExerciseFeedback, nextMetrics: FrameMetrics) => {
      frameIndexRef.current += 1;

      // 1. 中文語音教練計數與錯誤姿勢提醒
      if (nextFeedback.repCount > prevRepCountRef.current) {
        speechRef.current.speakRepCount(nextFeedback.repCount);
      }
      prevRepCountRef.current = nextFeedback.repCount;

      if (nextFeedback.warnings.length > 0) {
        const topWarn = nextFeedback.warnings[0];
        speechRef.current.speakWarning(topWarn.code, topWarn.speechZh);
      }

      // 2. 若正在錄製實驗數據，逐幀寫入記憶體陣列
      if (isLoggingRef.current) {
        csvRecordsRef.current.push({
          frameIdx: frameIndexRef.current,
          timestamp: new Date().toISOString(),
          exercise: nextFeedback.exerciseNameZh,
          activeSide: nextFeedback.activeSide,
          stage: nextFeedback.stage,
          repCount: nextFeedback.repCount,
          preprocessMode: CanvasImagePreprocessor.describeMode(preprocessConfigRef.current),
          fps: nextMetrics.fps,
          preprocessMs: nextMetrics.preprocessMs,
          inferenceMs: nextMetrics.inferenceMs,
          rawCoreVisibility: nextMetrics.rawCoreVis,
          preprocCoreVisibility: nextMetrics.preprocCoreVis,
          allVisibility: nextMetrics.allVis,
          jitterPx: nextMetrics.jitterPx,
          primaryAngle: nextFeedback.primaryAngle,
          secondaryAngle: nextFeedback.secondaryAngle,
          isFormValid: nextFeedback.isFormValid,
          warnings: nextFeedback.warnings.map((w) => w.messageZh).join(' | '),
        });
      }

      // 3. 每 2 幀更新一次 React UI 與折線圖歷史（約 15~30Hz，維持極致流暢渲染）
      uiThrottleCounterRef.current += 1;
      if (uiThrottleCounterRef.current % 2 === 0 || nextFeedback.warnings.length > 0) {
        setFeedback(nextFeedback);
        setMetrics(nextMetrics);
        if (isLoggingRef.current) {
          setLoggedCount(csvRecordsRef.current.length);
        }
        setAngleHistory((prev) => {
          const next = [
            ...prev,
            {
              timeLabel: String(frameIndexRef.current),
              primary: nextFeedback.primaryAngle,
              secondary: nextFeedback.secondaryAngle,
            },
          ];
          return next.length > 90 ? next.slice(next.length - 90) : next;
        });
      }
    },
    [],
  );

  // 完整保留原版鍵盤快捷鍵：1, 2, P, C, G, V, S, L, R, Space
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePause();
        return;
      }

      const key = e.key.toLowerCase();
      switch (key) {
        case '1':
          handleSelectExercise('squat');
          break;
        case '2':
          handleSelectExercise('curl');
          break;
        case 'p':
          handleToggleAllPreprocess();
          break;
        case 'c':
          handleToggleClahe();
          break;
        case 'g':
          handleToggleGaussian();
          break;
        case 'v':
          handleToggleSplitView();
          break;
        case 'r':
          handleReset();
          break;
        case 's':
          handleSnapshot();
          break;
        case 'l':
          handleToggleLogging();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleReset,
    handleSelectExercise,
    handleSnapshot,
    handleToggleAllPreprocess,
    handleToggleClahe,
    handleToggleGaussian,
    handleToggleLogging,
    handleTogglePause,
    handleToggleSplitView,
  ]);

  return (
    <main
      onClick={() => speechRef.current.unlock()}
      className="flex h-dvh w-screen overflow-hidden bg-[#090d16] text-slate-100"
    >
      {/* 左側（電腦雙欄）或 全螢幕（手機端）：即時相機骨架與前處理對比舞台 */}
      <section className="relative flex flex-1 flex-col overflow-hidden">
        <CameraStage
          ref={stageRef}
          analyzer={activeAnalyzer}
          smoother={smoother}
          preprocessConfig={preprocessConfig}
          facingMode={facingMode}
          isPaused={isPaused}
          uploadedVideoUrl={uploadedVideoUrl}
          onSplitRatioChange={handleSplitRatioChange}
          onFrameResult={handleFrameResult}
          onModelStatusChange={handleModelStatusChange}
        />

        {/* 模型載入中輕量提示膠囊 */}
        {modelStatus !== 'ready' && (
          <div className="pointer-events-none absolute bottom-28 left-1/2 z-30 -translate-x-1/2 lg:bottom-6">
            <div
              className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md ${
                modelStatus === 'error'
                  ? 'border-red-500/70 bg-red-950/85 text-red-200'
                  : 'border-cyan-500/50 bg-slate-900/85 text-cyan-200'
              }`}
            >
              {modelStatus === 'loading' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{modelMessage}</span>
            </div>
          </div>
        )}

        {/* 手機端（< 1024px）全螢幕懸浮 HUD */}
        <MobileOverlayHUD
          exerciseKey={exerciseKey}
          feedback={feedback}
          metrics={metrics}
          preprocessConfig={preprocessConfig}
          voiceEnabled={voiceEnabled}
          isLogging={isLogging}
          loggedCount={loggedCount}
          onSelectExercise={handleSelectExercise}
          onToggleCameraFacing={handleToggleCameraFacing}
          onToggleVoice={handleToggleVoice}
          onToggleAllPreprocess={handleToggleAllPreprocess}
          onToggleSplitView={handleToggleSplitView}
          onReset={handleReset}
          onSnapshot={handleSnapshot}
          onToggleLogging={handleToggleLogging}
        />

        {/* 電腦端（>= 1024px）底部快捷鍵提示狀態列 */}
        <div className="hidden items-center justify-between border-t border-slate-800/80 bg-slate-950/90 px-4 py-1.5 text-[11px] text-slate-400 lg:flex">
          <span>
            快捷鍵：[1] 深蹲 · [2] 彎舉 · [P] 前處理總開關 · [G] 高斯降噪 · [C] CLAHE · [V] 分割對比 · [Space] 暫停 · [S] 截圖 · [L] CSV · [R] 重置
          </span>
          <span className="font-mono text-slate-500">
            推論耗時 {metrics.inferenceMs.toFixed(1)} ms · 抖動 {metrics.jitterPx.toFixed(2)} px
          </span>
        </div>
      </section>

      {/* 右側（>= 1024px 電腦投影演示雙欄模式）：即時角度圖表與實驗控制儀表板 */}
      <DesktopDashboard
        exerciseKey={exerciseKey}
        sideMode={sideMode}
        feedback={feedback}
        metrics={metrics}
        angleHistory={angleHistory}
        preprocessConfig={preprocessConfig}
        voiceEnabled={voiceEnabled}
        isPaused={isPaused}
        isLogging={isLogging}
        loggedCount={loggedCount}
        hasUploadedVideo={Boolean(uploadedVideoUrl)}
        onSelectExercise={handleSelectExercise}
        onChangeSideMode={handleChangeSideMode}
        onToggleGaussian={handleToggleGaussian}
        onToggleClahe={handleToggleClahe}
        onToggleAllPreprocess={handleToggleAllPreprocess}
        onToggleSplitView={handleToggleSplitView}
        onChangeClipLimit={handleChangeClipLimit}
        onToggleVoice={handleToggleVoice}
        onTogglePause={handleTogglePause}
        onToggleCameraFacing={handleToggleCameraFacing}
        onReset={handleReset}
        onSnapshot={handleSnapshot}
        onToggleLogging={handleToggleLogging}
        onUploadVideo={handleUploadVideo}
        onUseLiveCamera={handleUseLiveCamera}
      />
    </main>
  );
};

export default App;
