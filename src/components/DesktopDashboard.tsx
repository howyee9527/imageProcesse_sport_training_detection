/**
 * 電腦演示端（寬螢幕 >= 1024px）右側專業實驗與教練儀表板（DesktopDashboard）。
 *
 * 專為期末專題上台投影 Demo 設計：
 * - 大字體動作次數、狀態機階段、主/輔關節角度與進度條
 * - 即時關節角度軌跡折線圖（AngleTrendChart）
 * - 傳統影像前處理消融實驗控制區（高斯濾波、YUV-CLAHE、Clip Limit 調整、Before/After 分割滑桿）
 * - 原始畫面（Raw） vs 前處理畫面（Preprocessed）之核心關節平均可見度即時對比條
 * - 支援載入本地 .mp4 測試影片循環播放、一鍵下載 .png 骨架對比截圖、錄製並匯出 .csv 實驗數據。
 */

import React, { useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileSpreadsheet,
  Film,
  FlipHorizontal2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AnglePoint,
  ExerciseFeedback,
  ExerciseKey,
  FrameMetrics,
  PreprocessConfig,
  SideMode,
} from '../types/fitness';
import { AngleTrendChart } from './AngleTrendChart';

interface DesktopDashboardProps {
  exerciseKey: ExerciseKey;
  sideMode: SideMode;
  feedback: ExerciseFeedback;
  metrics: FrameMetrics;
  angleHistory: AnglePoint[];
  preprocessConfig: PreprocessConfig;
  voiceEnabled: boolean;
  isPaused: boolean;
  isLogging: boolean;
  loggedCount: number;
  hasUploadedVideo: boolean;
  onSelectExercise: (key: ExerciseKey) => void;
  onChangeSideMode: (mode: SideMode) => void;
  onToggleGaussian: () => void;
  onToggleClahe: () => void;
  onToggleAllPreprocess: () => void;
  onToggleSplitView: () => void;
  onChangeClipLimit: (val: number) => void;
  onToggleVoice: () => void;
  onTogglePause: () => void;
  onToggleCameraFacing: () => void;
  onReset: () => void;
  onSnapshot: () => void;
  onToggleLogging: () => void;
  onUploadVideo: (file: File) => void;
  onUseLiveCamera: () => void;
}

export const DesktopDashboard: React.FC<DesktopDashboardProps> = ({
  exerciseKey,
  sideMode,
  feedback,
  metrics,
  angleHistory,
  preprocessConfig,
  voiceEnabled,
  isPaused,
  isLogging,
  loggedCount,
  hasUploadedVideo,
  onSelectExercise,
  onChangeSideMode,
  onToggleGaussian,
  onToggleClahe,
  onToggleAllPreprocess,
  onToggleSplitView,
  onChangeClipLimit,
  onToggleVoice,
  onTogglePause,
  onToggleCameraFacing,
  onReset,
  onSnapshot,
  onToggleLogging,
  onUploadVideo,
  onUseLiveCamera,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isSquat = exerciseKey === 'squat';
  const primaryName = isSquat ? '膝關節夾角' : '肘關節夾角';
  const secondaryName = isSquat ? '軀幹前傾角' : '大臂穩定角';

  const visDiff = metrics.preprocCoreVis - metrics.rawCoreVis;
  const visDiffPct = (visDiff * 100).toFixed(1);

  return (
    <aside className="hidden h-full w-[440px] shrink-0 flex-col gap-3.5 overflow-y-auto border-l border-slate-800/90 bg-slate-950/95 p-4 xl:w-[470px] lg:flex">
      {/* 標題與系統效能列 */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-base font-extrabold tracking-wide text-white">
            <Activity className="h-5 w-5 text-cyan-400" />
            AI 居家健身教練
          </h1>
          <p className="text-[11px] text-slate-400">
            影像處理導論期末專題 · CLAHE + MediaPipe Pose
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 font-mono text-xs font-bold text-emerald-400">
            {metrics.fps.toFixed(1)} FPS
          </span>
          <button
            type="button"
            onClick={onToggleVoice}
            title="中文語音教練開關"
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${
              voiceEnabled
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-slate-900 text-slate-400'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* 動作切換與側邊模式選取 */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-1.5">
        <button
          type="button"
          onClick={() => onSelectExercise('squat')}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            isSquat
              ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-300 hover:bg-slate-800/70'
          }`}
        >
          [1] 深蹲 Squat
        </button>
        <button
          type="button"
          onClick={() => onSelectExercise('curl')}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            !isSquat
              ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-300 hover:bg-slate-800/70'
          }`}
        >
          [2] 二頭肌彎舉 Curl
        </button>
      </div>

      {/* 核心計數與即時關節角度卡片 */}
      <div className="rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900/95 to-slate-900/50 p-4 shadow-lg">
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-3">
            <span className="text-5xl font-black tracking-tight text-white tabular-nums">
              {feedback.repCount}
            </span>
            <div>
              <div className="text-xs font-bold text-cyan-300">有效次數 (REPS)</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    feedback.stage === 'IDLE'
                      ? 'bg-amber-400'
                      : feedback.isFormValid
                        ? 'bg-emerald-400'
                        : 'bg-red-400'
                  }`}
                />
                <span className="font-semibold text-slate-200">階段：{feedback.stage}</span>
                <span className="text-slate-400">
                  ({feedback.activeSide === 'left' ? 'Side: L' : 'Side: R'})
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="偵測側別模式"
              value={sideMode}
              onChange={(e) => onChangeSideMode(e.target.value as SideMode)}
              className="rounded-xl border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-400"
            >
              <option value="auto">單側自適應</option>
              <option value="left">鎖定左側 L</option>
              <option value="right">鎖定右側 R</option>
            </select>
            <button
              type="button"
              onClick={onReset}
              title="[R] 重置計數與狀態機"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-200 hover:border-cyan-400/60 hover:text-cyan-300"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 雙角度指標格 */}
        <div className="mt-3.5 grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
            <div className="text-[11px] text-slate-400">{primaryName}</div>
            <div className="mt-0.5 font-mono text-xl font-bold text-cyan-300 tabular-nums">
              {feedback.primaryAngle !== null ? `${feedback.primaryAngle.toFixed(1)}°` : '-- °'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
            <div className="text-[11px] text-slate-400">{secondaryName}</div>
            <div className="mt-0.5 font-mono text-xl font-bold text-amber-300 tabular-nums">
              {feedback.secondaryAngle !== null ? `${feedback.secondaryAngle.toFixed(1)}°` : '-- °'}
            </div>
          </div>
        </div>

        {/* 進度條 */}
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-[11px] text-slate-400">
            <span>動作完成進度</span>
            <span className="font-mono font-semibold text-cyan-300">
              {Math.round(feedback.progress)}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              style={{ width: `${Math.round(feedback.progress)}%` }}
              className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-75"
            />
          </div>
        </div>

        {/* 即時生物力學姿勢狀態標籤（依優先級顯示最關鍵提示） */}
        <div
          className={`mt-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
            feedback.warnings.length > 0
              ? 'border-red-500/60 bg-red-950/50 text-red-200'
              : feedback.stage === 'IDLE'
                ? 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                : 'border-emerald-500/40 bg-emerald-950/35 text-emerald-300'
          }`}
        >
          {feedback.warnings.length > 0 ? (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{feedback.warnings[0].messageZh}</span>
            </>
          ) : feedback.stage === 'IDLE' ? (
            <>
              <Activity className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{isSquat ? '請站直面對或側對鏡頭準備開始' : '請自然伸直手臂準備開始'}</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>姿勢標準，動作穩定進行中</span>
            </>
          )}
        </div>
      </div>

      {/* 即時關節角度折線圖 */}
      <AngleTrendChart exerciseKey={exerciseKey} history={angleHistory} />

      {/* 影像前處理消融實驗與 Before/After 對比控制面板 */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
            <Sparkles className="h-4 w-4 text-cyan-400" />
            影像前處理消融實驗（耗時 {metrics.preprocessMs.toFixed(1)} ms）
          </span>
          <button
            type="button"
            onClick={onToggleAllPreprocess}
            className="text-[11px] font-semibold text-cyan-400 hover:underline"
          >
            [P] 一鍵全開/全關
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <button
            type="button"
            onClick={onToggleGaussian}
            className={`rounded-xl border px-2.5 py-2 font-semibold transition ${
              preprocessConfig.enableGaussian
                ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-800 bg-slate-950/60 text-slate-400'
            }`}
          >
            [G] 高斯降噪
          </button>
          <button
            type="button"
            onClick={onToggleClahe}
            className={`rounded-xl border px-2.5 py-2 font-semibold transition ${
              preprocessConfig.enableClahe
                ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-800 bg-slate-950/60 text-slate-400'
            }`}
          >
            [C] YUV-CLAHE
          </button>
          <button
            type="button"
            onClick={onToggleSplitView}
            className={`flex items-center justify-center gap-1 rounded-xl border px-2.5 py-2 font-semibold transition ${
              preprocessConfig.splitView
                ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                : 'border-slate-800 bg-slate-950/60 text-slate-300'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            [V] 分割對比
          </button>
        </div>

        {/* CLAHE ClipLimit 強度滑桿 */}
        <div className="mt-3 flex items-center gap-3 text-xs">
          <span className="shrink-0 text-slate-400">
            CLAHE 上限 ({preprocessConfig.claheClipLimit.toFixed(1)})
          </span>
          <input
            type="range"
            min={1.0}
            max={5.0}
            step={0.5}
            value={preprocessConfig.claheClipLimit}
            onChange={(e) => onChangeClipLimit(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-cyan-400"
          />
        </div>

        {/* Raw vs Preprocessed 核心關節平均可見度即時量化比較 */}
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-[11px]">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-semibold text-slate-300">核心關節平均可見度對比</span>
            <span
              className={`font-mono font-bold ${
                visDiff >= 0 ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {visDiff >= 0 ? `+${visDiffPct}%` : `${visDiffPct}%`}
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="w-16 text-slate-400">原始 RAW</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                <div
                  style={{ width: `${Math.round(metrics.rawCoreVis * 100)}%` }}
                  className="h-full bg-slate-400"
                />
              </div>
              <span className="w-10 text-right font-mono text-slate-300">
                {metrics.rawCoreVis.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-16 text-cyan-300">前處理後</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                <div
                  style={{ width: `${Math.round(metrics.preprocCoreVis * 100)}%` }}
                  className="h-full bg-cyan-400"
                />
              </div>
              <span className="w-10 text-right font-mono font-bold text-cyan-300">
                {metrics.preprocCoreVis.toFixed(2)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 影像來源控制與實驗匯出（CSV / PNG / 測試影片） */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <button
          type="button"
          onClick={onSnapshot}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 py-2.5 font-semibold text-slate-100 transition hover:border-cyan-400/70 hover:text-cyan-300"
        >
          <Camera className="h-4 w-4 text-cyan-400" />
          [S] 下載對比截圖
        </button>

        <button
          type="button"
          onClick={onToggleLogging}
          className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 font-semibold transition ${
            isLogging
              ? 'border-red-500/80 bg-red-500/25 text-red-100'
              : 'border-slate-700 bg-slate-900 text-slate-100 hover:border-emerald-400/70 hover:text-emerald-300'
          }`}
        >
          <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
          {isLogging ? `[L] 停止並匯出 (${loggedCount})` : '[L] 錄製實驗 CSV'}
        </button>

        <button
          type="button"
          onClick={onTogglePause}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 py-2 font-medium text-slate-300 hover:text-white"
        >
          {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          {isPaused ? '[Space] 繼續' : '[Space] 單幀暫停'}
        </button>

        {hasUploadedVideo ? (
          <button
            type="button"
            onClick={onUseLiveCamera}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-cyan-500/50 bg-cyan-500/15 py-2 font-medium text-cyan-200"
          >
            <Video className="h-3.5 w-3.5" />
            切回即時攝影機
          </button>
        ) : (
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 py-2 font-medium text-slate-300 hover:text-white"
            >
              <Film className="h-3.5 w-3.5" />
              測試影片
            </button>
            <button
              type="button"
              onClick={onToggleCameraFacing}
              title="切換前/後鏡頭"
              className="flex w-9 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/70 text-slate-300 hover:text-white"
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadVideo(file);
            e.target.value = '';
          }}
        />
      </div>
    </aside>
  );
};
