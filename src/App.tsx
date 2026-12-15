/**
 * AI 居家健身教練 Web PWA 主應用容器（App.tsx）。
 *
 * 整合：
 * 1. 雙動作狀態機（深蹲 SquatAnalyzer / 二頭肌彎舉 BicepCurlAnalyzer）與 EMA 雙抖動平滑濾波
 * 2. 動作開始偵測前標準動作規格說明（ExerciseSpecModal，同時涵蓋即時鏡頭與本地影片模式）
 * 3. 每一下動作紀錄與即時改善建議（RepRecord，支援本地影片時間戳跳轉檢視）
 * 4. 手機端全螢幕 App 介面（< 1024px）與電腦雙欄實驗投影儀表板（>= 1024px）RWD 無縫切換
 * 5. Web Speech API 中文語音教練、鍵盤快捷鍵（1, 2, P, C, G, V, S, L, R, Space）、CSV 與 PNG 匯出。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { CameraStage, type CameraStageHandle } from './components/CameraStage';
import { DesktopDashboard } from './components/DesktopDashboard';
import { ExerciseSpecModal } from './components/ExerciseSpecModal';
import { MobileOverlayHUD } from './components/MobileOverlayHUD';
import { VoiceCaptionBubble } from './components/VoiceCaptionBubble';
import { WorkoutSummaryModal } from './components/WorkoutSummaryModal';
import {
  CLAHE_CLIP_LIMIT_DEFAULT,
  CLAHE_TILE_GRID_SIZE,
  CURL_COUNT_ON_PEAK_DEFAULT,
  DEFAULT_ENABLE_CLAHE,
  DEFAULT_ENABLE_GAUSSIAN,
  MAX_MISSING_FRAMES,
  MIN_LANDMARK_VISIBILITY,
  SQUAT_LEFT_IDS,
} from './config/constants';
import { BicepCurlAnalyzer } from './exercises/bicepCurl';
import { OverheadPressAnalyzer } from './exercises/overheadPress';
import { SquatAnalyzer } from './exercises/squat';
import type {
  AnglePoint,
  CalibrationProfile,
  CsvLogRecord,
  ExerciseFeedback,
  ExerciseKey,
  FacingMode,
  FrameMetrics,
  LuminanceHistogramData,
  PreprocessConfig,
  RepRecord,
  SideMode,
} from './types/fitness';
import { useVoiceCoach } from './hooks/useVoiceCoach';
import {
  downloadSnapshotPng,
  exportExperimentCsv,
  exportWorkoutSummaryCsv,
} from './utils/exporter';
import { OneEuroSmoother } from './utils/geometry';
import { CanvasImagePreprocessor } from './utils/preprocessing';

const INITIAL_FEEDBACK: ExerciseFeedback = {
  exerciseKey: 'squat',
  exerciseNameZh: '深蹲',
  repCount: 0,
  stage: 'IDLE',
  primaryAngle: null,
  secondaryAngle: null,
  extraAngle: null,
  progress: 0,
  isFormValid: true,
  warnings: [],
  activeSide: 'left',
  coreLandmarkIds: SQUAT_LEFT_IDS,
  faultSegments: [],
  missingJoints: [],
  lowVisFrames: 0,
  completedRep: null,
};

const INITIAL_METRICS: FrameMetrics = {
  fps: 0,
  preprocessMs: 0,
  inferenceMs: 0,
  preprocCoreVis: 0,
  rawCoreVis: 0,
  allVis: 0,
  rawJitterPx: 0,
  jitterPx: 0,
  lowConfRatioPct: 0,
  using3DWorld: false,
  adaptiveThrottleActive: false,
};

export const App: React.FC = () => {
  const stageRef = useRef<CameraStageHandle | null>(null);
  const {
    voiceEnabled,
    caption,
    unlockVoice,
    toggleVoice,
    resetTracking: resetVoiceTracking,
    stopAllVoice,
    speakExerciseIntro,
    speakTrainingStart,
    processFrameFeedback,
  } = useVoiceCoach(true);

  const analyzers = useMemo(
    () => ({
      squat: new SquatAnalyzer('auto'),
      curl: new BicepCurlAnalyzer('auto', CURL_COUNT_ON_PEAK_DEFAULT),
      press: new OverheadPressAnalyzer('auto'),
    }),
    [],
  );

  // 升級為速度自適應 One Euro Filter（靜止強平滑消抖、快速移動低延遲）
  const smoother = useMemo(
    () =>
      new OneEuroSmoother({
        minVisibility: MIN_LANDMARK_VISIBILITY,
        maxMissingFrames: MAX_MISSING_FRAMES,
      }),
    [],
  );

  const [exerciseKey, setExerciseKey] = useState<ExerciseKey>('squat');
  const [sideMode, setSideMode] = useState<SideMode>('auto');
  const [curlCountOnPeak, setCurlCountOnPeak] = useState<boolean>(CURL_COUNT_ON_PEAK_DEFAULT);
  const [facingMode, setFacingMode] = useState<FacingMode>('user');
  const [isPaused, setIsPaused] = useState(false);

  // 3 秒自然站立動態體型校準 & 標準站位輪廓線引導
  const [calibration, setCalibration] = useState<CalibrationProfile | null>(null);
  const [isCalibrating, setIsCalibrating] = useState<boolean>(false);
  const [showSilhouetteGuide, setShowSilhouetteGuide] = useState<boolean>(true);

  // 本地測試影片狀態
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);
  const [uploadedVideoName, setUploadedVideoName] = useState<string | null>(null);
  const [videoPlaybackRate, setVideoPlaybackRate] = useState<number>(1);

  // 動作開始偵測前標準規格說明視窗與訓練結算戰報狀態
  const [isSpecModalOpen, setIsSpecModalOpen] = useState<boolean>(true);
  const [autoShowSpecOnSwitch, setAutoShowSpecOnSwitch] = useState<boolean>(true);
  const [isSummaryOpen, setIsSummaryOpen] = useState<boolean>(false);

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
  const [histogramData, setHistogramData] = useState<LuminanceHistogramData | null>(null);
  const [repRecords, setRepRecords] = useState<RepRecord[]>([]);
  const [sessionRecords, setSessionRecords] = useState<RepRecord[]>([]);

  // CSV 實驗記錄狀態
  const [isLogging, setIsLogging] = useState(false);
  const [loggedCount, setLoggedCount] = useState(0);
  const isLoggingRef = useRef(false);
  isLoggingRef.current = isLogging;
  const csvRecordsRef = useRef<CsvLogRecord[]>([]);
  const latestAdviceRef = useRef<string>('');
  const frameIndexRef = useRef(0);
  const uiThrottleCounterRef = useRef(0);
  const isTrainingActiveRef = useRef(false);
  isTrainingActiveRef.current =
    !isSpecModalOpen && !isSummaryOpen && !isPaused && modelStatus === 'ready';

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

  const handleStartCalibration = useCallback(() => {
    setIsSpecModalOpen(false);
    setIsSummaryOpen(false);
    setIsPaused(false);
    setIsCalibrating(true);
  }, []);

  const handleCalibrationComplete = useCallback(
    (profile: CalibrationProfile) => {
      setIsCalibrating(false);
      setCalibration(profile);
      analyzers.squat.setCalibration(profile);
      analyzers.curl.setCalibration(profile);
      analyzers.press.setCalibration(profile);
    },
    [analyzers],
  );

  const handleClearCalibration = useCallback(() => {
    setCalibration(null);
    analyzers.squat.setCalibration(null);
    analyzers.curl.setCalibration(null);
    analyzers.press.setCalibration(null);
  }, [analyzers]);

  const resetAllTracking = useCallback(
    (targetAnalyzer = activeAnalyzer) => {
      targetAnalyzer.reset();
      smoother.reset();
      stageRef.current?.resetMetricsCounters();
      resetVoiceTracking();
      latestAdviceRef.current = '';
      setAngleHistory([]);
      setRepRecords([]);
      setFeedback({
        ...INITIAL_FEEDBACK,
        exerciseKey: targetAnalyzer.exerciseKey,
        exerciseNameZh: targetAnalyzer.exerciseNameZh,
      });
    },
    [activeAnalyzer, resetVoiceTracking, smoother],
  );

  // 切換健身動作模式（若開啟自動顯示規格，則先播報動作介紹，待點擊「開始訓練」才喊起跑指令）
  const handleSelectExercise = useCallback(
    (nextKey: ExerciseKey) => {
      unlockVoice();
      setExerciseKey((prev) => {
        if (prev === nextKey) return prev;
        const target = analyzers[nextKey];
        resetAllTracking(target);
        if (autoShowSpecOnSwitch) {
          setIsSpecModalOpen(true);
          speakExerciseIntro(nextKey);
        } else {
          speakTrainingStart(nextKey);
        }
        return nextKey;
      });
    },
    [
      analyzers,
      autoShowSpecOnSwitch,
      resetAllTracking,
      speakExerciseIntro,
      speakTrainingStart,
      unlockVoice,
    ],
  );

  const handleChangeSideMode = useCallback(
    (mode: SideMode) => {
      setSideMode(mode);
      analyzers.squat.setSideMode(mode);
      analyzers.curl.setSideMode(mode);
      analyzers.press.setSideMode(mode);
    },
    [analyzers],
  );

  const handleToggleCurlCountOnPeak = useCallback(() => {
    setCurlCountOnPeak((prev) => {
      const next = !prev;
      analyzers.curl.setCountOnPeak(next);
      return next;
    });
  }, [analyzers]);

  const handleReset = useCallback(() => {
    resetAllTracking(activeAnalyzer);
  }, [activeAnalyzer, resetAllTracking]);

  const handleClearRepRecords = useCallback(() => {
    setRepRecords([]);
    latestAdviceRef.current = '';
  }, []);

  const handleFinishWorkout = useCallback(() => {
    stopAllVoice();
    stageRef.current?.pauseVideo();
    setIsPaused(true);
    setIsSummaryOpen(true);
  }, [stopAllVoice]);

  const handleRestartWorkout = useCallback(() => {
    setIsSummaryOpen(false);
    setSessionRecords([]);
    csvRecordsRef.current = [];
    setLoggedCount(0);
    setIsLogging(false);
    resetAllTracking(activeAnalyzer);

    if (uploadedVideoUrl) {
      // 本地影片模式：歸零至第 0 秒並保持暫停，避免在原進度繼續播放
      setIsPaused(true);
      stageRef.current?.resetVideoToStart();
    } else {
      setIsPaused(false);
    }
  }, [activeAnalyzer, resetAllTracking, uploadedVideoUrl]);

  const handleExportSummaryCsv = useCallback(() => {
    if (csvRecordsRef.current.length > 0) {
      const modeDesc = CanvasImagePreprocessor.describeMode(preprocessConfigRef.current);
      exportExperimentCsv(csvRecordsRef.current, `${exerciseKey}_${modeDesc}`);
    } else if (sessionRecords.length > 0) {
      exportWorkoutSummaryCsv(sessionRecords);
    }
  }, [exerciseKey, sessionRecords]);

  const handleStartDetection = useCallback(() => {
    speakTrainingStart(exerciseKey);
    setIsSpecModalOpen(false);
    setIsPaused(false);
  }, [exerciseKey, speakTrainingStart]);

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
    toggleVoice();
  }, [toggleVoice]);

  const handleToggleCameraFacing = useCallback(() => {
    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
  }, []);

  const handleTogglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      if (next) stopAllVoice();
      return next;
    });
  }, [stopAllVoice]);

  const handleSnapshot = useCallback(() => {
    const disp = stageRef.current?.getDisplayCanvas();
    const over = stageRef.current?.getOverlayCanvas();
    if (!disp || !over) return;
    const modeDesc = CanvasImagePreprocessor.describeMode(preprocessConfigRef.current);
    const label = `${activeAnalyzer.exerciseNameZh} | ${modeDesc} | ${feedback.repCount} 次`;
    downloadSnapshotPng(disp, over, label);
  }, [activeAnalyzer.exerciseNameZh, feedback.repCount]);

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

  // 載入本地測試影片：自動取消校準並採用標準人體比例（避免影片開頭微蹲誤校準），並重置紀錄
  const handleUploadVideo = useCallback(
    (file: File) => {
      setUploadedVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(file);
      });
      setUploadedVideoName(file.name);
      setVideoPlaybackRate(1);
      setIsPaused(false);
      setIsCalibrating(false);
      handleClearCalibration();
      resetAllTracking(activeAnalyzer);
      if (autoShowSpecOnSwitch) {
        setIsSpecModalOpen(true);
      }
    },
    [activeAnalyzer, autoShowSpecOnSwitch, handleClearCalibration, resetAllTracking],
  );

  const handleUseLiveCamera = useCallback(() => {
    setUploadedVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setUploadedVideoName(null);
    setIsPaused(false);
    resetAllTracking(activeAnalyzer);
  }, [activeAnalyzer, resetAllTracking]);

  const handleRestartVideoWithReset = useCallback(() => {
    resetAllTracking(activeAnalyzer);
    stageRef.current?.restartVideo();
  }, [activeAnalyzer, resetAllTracking]);

  const handleSeekVideo = useCallback((timeSec: number) => {
    stageRef.current?.seekVideo(timeSec);
  }, []);

  // 逐幀回呼：寫入動作紀錄、觸發語音、記錄 CSV 與更新儀表板
  const handleFrameResult = useCallback(
    (nextFeedback: ExerciseFeedback, nextMetrics: FrameMetrics) => {
      frameIndexRef.current += 1;

      // 1. 立即寫入新完成的動作紀錄與改善建議（不節流，同時寫入跨動作結算紀錄）
      if (nextFeedback.completedRep) {
        const record = nextFeedback.completedRep;
        latestAdviceRef.current = record.adviceZh;
        setRepRecords((prev) => [record, ...prev].slice(0, 60));
        setSessionRecords((prev) => [record, ...prev]);
      }

      // 2. 互動式 AI 語音教練：處理姿勢糾正、計數引導與 8 秒閒置鼓勵
      processFrameFeedback(nextFeedback, isTrainingActiveRef.current);

      // 3. 若正在錄製實驗數據，逐幀寫入記憶體陣列（含濾波前/後抖動與低信心幀比例）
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
          rawJitterPx: nextMetrics.rawJitterPx,
          jitterPx: nextMetrics.jitterPx,
          lowConfRatioPct: nextMetrics.lowConfRatioPct,
          primaryAngle: nextFeedback.primaryAngle,
          secondaryAngle: nextFeedback.secondaryAngle,
          isFormValid: nextFeedback.isFormValid,
          warnings: nextFeedback.warnings.map((w) => w.messageZh).join(' | '),
          latestAdvice: latestAdviceRef.current,
        });
      }

      // 4. 每 2 幀更新一次 React UI 與折線圖歷史
      uiThrottleCounterRef.current += 1;
      if (
        uiThrottleCounterRef.current % 2 === 0 ||
        nextFeedback.warnings.length > 0 ||
        Boolean(nextFeedback.completedRep)
      ) {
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
    [processFrameFeedback],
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
        if (isSpecModalOpen) {
          handleStartDetection();
        } else {
          handleTogglePause();
        }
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
        case '3':
          handleSelectExercise('press');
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
    handleStartDetection,
    handleToggleAllPreprocess,
    handleToggleClahe,
    handleToggleGaussian,
    handleToggleLogging,
    handleTogglePause,
    handleToggleSplitView,
    isSpecModalOpen,
  ]);

  return (
    <main
      onClick={unlockVoice}
      className="flex h-dvh w-screen overflow-hidden bg-[#0A0A0B] text-white"
    >
      {/* 動作開始偵測前標準動作規格說明視窗 */}
      <ExerciseSpecModal
        exerciseKey={exerciseKey}
        isOpen={isSpecModalOpen}
        isVideoMode={Boolean(uploadedVideoUrl)}
        videoFileName={uploadedVideoName}
        autoShowOnSwitch={autoShowSpecOnSwitch}
        onSelectExercise={(k) => {
          unlockVoice();
          if (k !== exerciseKey) {
            const target = analyzers[k];
            resetAllTracking(target);
            setExerciseKey(k);
            speakExerciseIntro(k);
          }
        }}
        onToggleAutoShow={setAutoShowSpecOnSwitch}
        onStartDetection={handleStartDetection}
        onClose={handleStartDetection}
      />

      {/* 訓練結算戰報彈窗 */}
      <WorkoutSummaryModal
        isOpen={isSummaryOpen}
        sessionRecords={sessionRecords}
        hasCsvFrames={csvRecordsRef.current.length > 0}
        csvFrameCount={csvRecordsRef.current.length}
        onExportCsv={handleExportSummaryCsv}
        onClose={() => {
          setIsSummaryOpen(false);
          setIsPaused(false);
        }}
        onRestartWorkout={handleRestartWorkout}
      />

      {/* 左側（電腦雙欄）或 全螢幕（手機端）：即時相機 / 本地影片舞台 */}
      <section className="relative flex flex-1 flex-col overflow-hidden">
        <CameraStage
          ref={stageRef}
          analyzer={activeAnalyzer}
          smoother={smoother}
          preprocessConfig={preprocessConfig}
          facingMode={facingMode}
          isPaused={isPaused}
          isDetectionActive={!isSpecModalOpen && !isSummaryOpen}
          showSilhouetteGuide={showSilhouetteGuide}
          isCalibrating={isCalibrating}
          onCalibrationComplete={handleCalibrationComplete}
          onCancelCalibration={() => setIsCalibrating(false)}
          uploadedVideoUrl={uploadedVideoUrl}
          uploadedVideoName={uploadedVideoName}
          videoPlaybackRate={videoPlaybackRate}
          onChangePlaybackRate={setVideoPlaybackRate}
          onTogglePause={handleTogglePause}
          onRestartVideoWithReset={handleRestartVideoWithReset}
          onSplitRatioChange={handleSplitRatioChange}
          onFrameResult={handleFrameResult}
          onHistogramUpdate={setHistogramData}
          onModelStatusChange={handleModelStatusChange}
        />

        {/* 互動式 AI 語音教練即時字幕氣泡（方便無聲環境或上台演示） */}
        <VoiceCaptionBubble caption={caption} voiceEnabled={voiceEnabled} />

        {/* 模型載入中輕量提示膠囊 */}
        {modelStatus !== 'ready' && (
          <div className="pointer-events-none absolute bottom-28 left-1/2 z-30 -translate-x-1/2 lg:bottom-14">
            <div
              className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md ${
                modelStatus === 'error'
                  ? 'bg-[#FF453A]/20 text-[#FF453A]'
                  : 'bg-[#141416]/90 text-[#D4FF00]'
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
          repRecords={repRecords}
          preprocessConfig={preprocessConfig}
          voiceEnabled={voiceEnabled}
          isLogging={isLogging}
          loggedCount={loggedCount}
          hasUploadedVideo={Boolean(uploadedVideoUrl)}
          onSelectExercise={handleSelectExercise}
          onOpenSpecModal={() => setIsSpecModalOpen(true)}
          onUploadVideo={handleUploadVideo}
          onUseLiveCamera={handleUseLiveCamera}
          onToggleCameraFacing={handleToggleCameraFacing}
          onToggleVoice={handleToggleVoice}
          onToggleAllPreprocess={handleToggleAllPreprocess}
          onToggleSplitView={handleToggleSplitView}
          onReset={handleReset}
          onFinishWorkout={handleFinishWorkout}
          onSnapshot={handleSnapshot}
          onToggleLogging={handleToggleLogging}
        />

        {/* 電腦端（>= 1024px）低調極簡底部快捷鍵狀態列 */}
        <div className="hidden items-center justify-between bg-[#0A0A0B] px-5 py-2 text-[11px] text-zinc-500 lg:flex">
          <span>
            快捷鍵：1/2/3 切換動作 · P 前處理 · G 高斯 · C CLAHE · V 分割對比 · Space 暫停 · S 截圖 · L CSV · R 歸零
          </span>
          <span className="font-display text-xs tracking-wide text-zinc-500">
            FORMFLOW · {metrics.using3DWorld ? '3D World' : '2D'} · One Euro
            {metrics.adaptiveThrottleActive ? ' · 降頻保護' : ''} · {metrics.fps.toFixed(0)} FPS
          </span>
        </div>
      </section>

      {/* 右側（>= 1024px 電腦投影演示雙欄模式）：儀表板、動作紀錄與改善建議 */}
      <DesktopDashboard
        exerciseKey={exerciseKey}
        sideMode={sideMode}
        curlCountOnPeak={curlCountOnPeak}
        calibration={calibration}
        isCalibrating={isCalibrating}
        showSilhouetteGuide={showSilhouetteGuide}
        feedback={feedback}
        metrics={metrics}
        angleHistory={angleHistory}
        histogramData={histogramData}
        repRecords={repRecords}
        preprocessConfig={preprocessConfig}
        voiceEnabled={voiceEnabled}
        isPaused={isPaused}
        isLogging={isLogging}
        loggedCount={loggedCount}
        hasUploadedVideo={Boolean(uploadedVideoUrl)}
        onSelectExercise={handleSelectExercise}
        onChangeSideMode={handleChangeSideMode}
        onToggleCurlCountOnPeak={handleToggleCurlCountOnPeak}
        onStartCalibration={handleStartCalibration}
        onClearCalibration={handleClearCalibration}
        onToggleSilhouetteGuide={() => setShowSilhouetteGuide((prev) => !prev)}
        onOpenSpecModal={() => setIsSpecModalOpen(true)}
        onClearRepRecords={handleClearRepRecords}
        onSeekVideo={handleSeekVideo}
        onToggleGaussian={handleToggleGaussian}
        onToggleClahe={handleToggleClahe}
        onToggleAllPreprocess={handleToggleAllPreprocess}
        onToggleSplitView={handleToggleSplitView}
        onChangeClipLimit={handleChangeClipLimit}
        onToggleVoice={handleToggleVoice}
        onTogglePause={handleTogglePause}
        onToggleCameraFacing={handleToggleCameraFacing}
        onReset={handleReset}
        onFinishWorkout={handleFinishWorkout}
        onSnapshot={handleSnapshot}
        onToggleLogging={handleToggleLogging}
        onUploadVideo={handleUploadVideo}
        onUseLiveCamera={handleUseLiveCamera}
      />
    </main>
  );
};

export default App;
