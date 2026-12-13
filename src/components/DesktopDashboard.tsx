/**
 * 電腦演示端（寬螢幕 >= 1024px）右側專業實驗與教練儀表板（DesktopDashboard）。
 *
 * 專為期末專題上台投影 Demo 與本地影片對照實驗設計：
 * - 大字體動作次數、狀態機階段、主/輔關節角度與進度條（含彎舉「頂點計數/完整下放計數」切換）
 * - 「標準動作規格」一鍵查閱按鈕
 * - 動作紀錄與即時改善建議面板（支援點擊本地影片秒數跳轉檢視）
 * - 即時關節角度軌跡折線圖（AngleTrendChart）
 * - 傳統影像前處理消融實驗控制區（含 SDD 4.4 低信心幀比例與 EMA 濾波前後抖動對比）
 * - 支援載入本地 .mp4 測試影片、一鍵下載 .png 骨架對比截圖、錄製並匯出 .csv 實驗數據。
 */

import React, { useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  FileSpreadsheet,
  Film,
  Flag,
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
  LuminanceHistogramData,
  PreprocessConfig,
  RepRecord,
  SideMode,
} from '../types/fitness';
import { AngleTrendChart } from './AngleTrendChart';
import { LuminanceHistogram } from './LuminanceHistogram';
import { RepHistoryPanel } from './RepHistoryPanel';

interface DesktopDashboardProps {
  exerciseKey: ExerciseKey;
  sideMode: SideMode;
  curlCountOnPeak: boolean;
  feedback: ExerciseFeedback;
  metrics: FrameMetrics;
  angleHistory: AnglePoint[];
  histogramData: LuminanceHistogramData | null;
  repRecords: RepRecord[];
  preprocessConfig: PreprocessConfig;
  voiceEnabled: boolean;
  isPaused: boolean;
  isLogging: boolean;
  loggedCount: number;
  hasUploadedVideo: boolean;
  onSelectExercise: (key: ExerciseKey) => void;
  onChangeSideMode: (mode: SideMode) => void;
  onToggleCurlCountOnPeak: () => void;
  onOpenSpecModal: () => void;
  onClearRepRecords: () => void;
  onSeekVideo?: (timeSec: number) => void;
  onToggleGaussian: () => void;
  onToggleClahe: () => void;
  onToggleAllPreprocess: () => void;
  onToggleSplitView: () => void;
  onChangeClipLimit: (val: number) => void;
  onToggleVoice: () => void;
  onTogglePause: () => void;
  onToggleCameraFacing: () => void;
  onReset: () => void;
  onFinishWorkout: () => void;
  onSnapshot: () => void;
  onToggleLogging: () => void;
  onUploadVideo: (file: File) => void;
  onUseLiveCamera: () => void;
}

export const DesktopDashboard: React.FC<DesktopDashboardProps> = ({
  exerciseKey,
  sideMode,
  curlCountOnPeak,
  feedback,
  metrics,
  angleHistory,
  histogramData,
  repRecords,
  preprocessConfig,
  voiceEnabled,
  isPaused,
  isLogging,
  loggedCount,
  hasUploadedVideo,
  onSelectExercise,
  onChangeSideMode,
  onToggleCurlCountOnPeak,
  onOpenSpecModal,
  onClearRepRecords,
  onSeekVideo,
  onToggleGaussian,
  onToggleClahe,
  onToggleAllPreprocess,
  onToggleSplitView,
  onChangeClipLimit,
  onToggleVoice,
  onTogglePause,
  onToggleCameraFacing,
  onReset,
  onFinishWorkout,
  onSnapshot,
  onToggleLogging,
  onUploadVideo,
  onUseLiveCamera,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isSquat = exerciseKey === 'squat';
  const isCurl = exerciseKey === 'curl';
  const isPress = exerciseKey === 'press';
  const primaryName = isSquat ? '膝關節夾角' : '肘關節夾角';
  const secondaryName = isSquat ? '軀幹前傾角' : isPress ? '軀幹直立角' : '大臂穩定角';

  const visDiff = metrics.preprocCoreVis - metrics.rawCoreVis;
  const visDiffPct = (visDiff * 100).toFixed(1);
  const jitterReductionPct =
    metrics.rawJitterPx > 0.05
      ? Math.max(0, ((metrics.rawJitterPx - metrics.jitterPx) / metrics.rawJitterPx) * 100)
      : 0;

  return (
    <aside className="hidden h-full w-[440px] shrink-0 flex-col gap-3.5 overflow-y-auto border-l border-slate-800/90 bg-slate-950/95 p-4 xl:w-[475px] lg:flex">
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
          <button
            type="button"
            onClick={onOpenSpecModal}
            title="檢視標準動作規格說明"
            className="flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-bold text-cyan-300 transition hover:bg-cyan-500/20"
          >
            <BookOpen className="h-3.5 w-3.5" />
            動作規格
          </button>
          <span className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-xs font-bold text-emerald-400">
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
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-1.5">
        <button
          type="button"
          onClick={() => onSelectExercise('squat')}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            isSquat
              ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-300 hover:bg-slate-800/70'
          }`}
        >
          [1] 深蹲
        </button>
        <button
          type="button"
          onClick={() => onSelectExercise('curl')}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            isCurl
              ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-300 hover:bg-slate-800/70'
          }`}
        >
          [2] 彎舉
        </button>
        <button
          type="button"
          onClick={() => onSelectExercise('press')}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            isPress
              ? 'bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-300 hover:bg-slate-800/70'
          }`}
        >
          [3] 肩推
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

        {/* 彎舉模式專屬 SDD 5.5 計數時機切換 */}
        {isCurl && (
          <div className="mt-2.5 flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-1.5 text-[11px]">
            <span className="text-slate-400">計數時機（SDD 5.5）</span>
            <button
              type="button"
              onClick={onToggleCurlCountOnPeak}
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 font-semibold text-cyan-300 hover:bg-cyan-500/20"
            >
              {curlCountOnPeak ? '頂點收縮即計數' : '完整離心下放計數（推薦）'}
            </button>
          </div>
        )}

        {/* 角度指標格 */}
        <div className={`mt-3 grid gap-2 ${isCurl || isPress ? 'grid-cols-3' : 'grid-cols-2'}`}>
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
          {isCurl && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="text-[11px] text-slate-400">軀幹直立角</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-emerald-300 tabular-nums">
                {feedback.extraAngle !== null && feedback.extraAngle !== undefined
                  ? `${feedback.extraAngle.toFixed(1)}°`
                  : '-- °'}
              </div>
            </div>
          )}
          {isPress && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="text-[11px] text-slate-400">腕肩水平偏移</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-emerald-300 tabular-nums">
                {feedback.extraAngle !== null && feedback.extraAngle !== undefined
                  ? `${feedback.extraAngle.toFixed(0)}%`
                  : '-- %'}
              </div>
            </div>
          )}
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

        {/* 即時生物力學姿勢狀態標籤 */}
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
              <span>
                {isSquat
                  ? '請站直面對或側對鏡頭準備開始'
                  : isPress
                    ? '請舉手至肩膀高度預備開始'
                    : '請自然伸直手臂準備開始'}
              </span>
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>姿勢標準，動作穩定進行中</span>
            </>
          )}
        </div>
      </div>

      {/* 動作紀錄與即時改善建議面板（即時鏡頭 & 本地影片共用） */}
      <RepHistoryPanel
        exerciseKey={exerciseKey}
        records={repRecords}
        onClearRecords={onClearRepRecords}
        onSeekVideo={hasUploadedVideo ? onSeekVideo : undefined}
      />

      {/* 即時關節角度折線圖 */}
      <AngleTrendChart exerciseKey={exerciseKey} history={angleHistory} />

      {/* 影像前處理消融實驗與 SDD 量化指標對比面板 */}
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

        {/* Raw vs Preprocessed 核心關節平均可見度與 SDD 4.4 低信心幀 / EMA 降抖對比 */}
        <div className="mt-3 space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-[11px]">
          <div className="flex items-center justify-between">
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

          <div className="grid grid-cols-2 gap-2 border-t border-slate-800/80 pt-2 font-mono text-[10px]">
            <div className="rounded-lg bg-slate-900/80 px-2 py-1.5">
              <div className="text-slate-400">低信心幀比例 (&lt;0.6)</div>
              <div className="mt-0.5 text-xs font-bold text-amber-300">
                {metrics.lowConfRatioPct.toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/80 px-2 py-1.5">
              <div className="text-slate-400">EMA 濾波抑抖 (原→滑)</div>
              <div className="mt-0.5 text-xs font-bold text-emerald-300">
                {metrics.rawJitterPx.toFixed(1)}→{metrics.jitterPx.toFixed(1)}px (-
                {jitterReductionPct.toFixed(0)}%)
              </div>
            </div>
          </div>
        </div>

        {/* 即時亮度直方圖（RAW vs YUV-CLAHE 曲線對比） */}
        <LuminanceHistogram
          data={histogramData}
          claheEnabled={preprocessConfig.enableClahe}
        />
      </div>

      {/* 影像來源控制與實驗匯出（CSV / PNG / 本地測試影片） */}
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
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={onUseLiveCamera}
              className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-cyan-500/50 bg-cyan-500/15 py-2 font-medium text-cyan-200"
            >
              <Video className="h-3.5 w-3.5" />
              即時鏡頭
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="更換本地測試影片"
              className="flex w-9 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-amber-300 hover:border-amber-400/60"
            >
              <Film className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 py-2 font-medium text-slate-300 hover:text-white"
            >
              <Film className="h-3.5 w-3.5" />
              本地影片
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

        <button
          type="button"
          onClick={onFinishWorkout}
          className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500/90 to-emerald-500/90 py-2.5 text-xs font-black text-slate-950 shadow-lg shadow-cyan-500/15 transition hover:brightness-110"
        >
          <Flag className="h-3.5 w-3.5" />
          結束訓練・查看結算戰報
        </button>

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
