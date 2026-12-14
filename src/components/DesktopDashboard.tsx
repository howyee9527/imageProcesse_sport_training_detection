/**
 * 電腦端專業運動教練與實驗室儀表板（DesktopDashboard）。
 *
 * 採用 Whoop / Nike Training Club / Apple Fitness+ 風格設計系統：
 * - 霧面碳黑（#0A0A0B）與石墨灰明度階梯（#141416 / #1C1C1F），告別發光框線
 * - 運動萊姆黃（#D4FF00）主強調色 + 柔和珊瑚紅（#FF453A）警示 + Barlow Condensed 競技數字
 * - 預設「訓練監控」模式保持呼吸感與留白；一鍵切換「CV Lab 實驗室」完整展示
 *   CLAHE / 高斯消融開關、即時亮度直方圖、FPS、EMA 抑抖量化、角度折線圖與 CSV 匯出。
 */

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  FileSpreadsheet,
  Film,
  Flag,
  FlaskConical,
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
  CalibrationProfile,
  ExerciseFeedback,
  ExerciseKey,
  FrameMetrics,
  LuminanceHistogramData,
  PreprocessConfig,
  RepRecord,
  SideMode,
} from '../types/fitness';
import { AngleRadialGauge } from './AngleRadialGauge';
import { AngleTrendChart } from './AngleTrendChart';
import { LuminanceHistogram } from './LuminanceHistogram';
import { RepHistoryPanel } from './RepHistoryPanel';

interface DesktopDashboardProps {
  exerciseKey: ExerciseKey;
  sideMode: SideMode;
  curlCountOnPeak: boolean;
  calibration: CalibrationProfile | null;
  isCalibrating: boolean;
  showSilhouetteGuide: boolean;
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
  onStartCalibration: () => void;
  onClearCalibration: () => void;
  onToggleSilhouetteGuide: () => void;
  onOpenSpecModal: () => void;
  onClearRepRecords: () => void;
  onSeekVideo: (timeSec: number) => void;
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

function getNaturalStageLabel(feedback: ExerciseFeedback): string {
  const sideZh = feedback.activeSide === 'left' ? '左側偵測' : '右側偵測';
  if (feedback.stage === 'IDLE') {
    return `準備就緒 · ${sideZh}`;
  }
  if (feedback.exerciseKey === 'squat') {
    return feedback.stage === 'DOWN' ? `底部鎖定 · ${sideZh}` : `站立預備 · ${sideZh}`;
  }
  if (feedback.exerciseKey === 'press') {
    return feedback.stage === 'UP' ? `頂點鎖定 · ${sideZh}` : `肩部預備 · ${sideZh}`;
  }
  return feedback.stage === 'UP' ? `頂峰收縮 · ${sideZh}` : `伸直預備 · ${sideZh}`;
}

export const DesktopDashboard: React.FC<DesktopDashboardProps> = ({
  exerciseKey,
  sideMode,
  curlCountOnPeak,
  calibration,
  isCalibrating,
  showSilhouetteGuide,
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
  onStartCalibration,
  onClearCalibration,
  onToggleSilhouetteGuide,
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
  const [activeTab, setActiveTab] = useState<'coach' | 'lab'>('coach');

  const isSquat = exerciseKey === 'squat';
  const isCurl = exerciseKey === 'curl';
  const isPress = exerciseKey === 'press';
  const secondaryName = isSquat ? '軀幹前傾角' : isPress ? '軀幹直立角' : '大臂穩定角';

  const visDiff = metrics.preprocCoreVis - metrics.rawCoreVis;
  const visDiffPct = (visDiff * 100).toFixed(1);
  const jitterReductionPct =
    metrics.rawJitterPx > 0.05
      ? Math.max(0, ((metrics.rawJitterPx - metrics.jitterPx) / metrics.rawJitterPx) * 100)
      : 0;

  const naturalStageText = getNaturalStageLabel(feedback);

  return (
    <aside className="hidden h-full w-[450px] shrink-0 flex-col gap-5 overflow-y-auto bg-[#0A0A0B] p-6 xl:w-[480px] lg:flex">
      {/* 品牌頂部列 + 語音 / 規格 / CV Lab 分頁切換 */}
      <header className="flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#D4FF00]" />
            <h1 className="font-display text-2xl font-extrabold tracking-wider text-white">
              FORMFLOW
            </h1>
          </div>
          <p className="mt-0.5 text-[11px] font-medium tracking-wide text-zinc-500">
            AI Biomechanics Coach
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSpecModal}
            title="動作要領指南"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#141416] text-zinc-300 transition hover:bg-[#1C1C1F] hover:text-white"
          >
            <BookOpen className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleVoice}
            title={voiceEnabled ? '關閉中文語音教練' : '開啟中文語音教練'}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              voiceEnabled
                ? 'bg-[#1C1C1F] text-[#D4FF00]'
                : 'bg-[#141416] text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab((prev) => (prev === 'coach' ? 'lab' : 'coach'))}
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === 'lab'
                ? 'bg-[#D4FF00] text-[#0A0A0B]'
                : 'bg-[#141416] text-zinc-300 hover:bg-[#1C1C1F] hover:text-white'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>{activeTab === 'lab' ? '返回訓練' : 'CV Lab'}</span>
          </button>
        </div>
      </header>

      {/* 乾淨的膠囊動作切換器（Segmented Control，鍵盤 1/2/3 保留背景可用） */}
      <div className="grid grid-cols-3 gap-1 rounded-full bg-[#141416] p-1">
        {(
          [
            { key: 'squat' as const, label: '深蹲 Squat' },
            { key: 'curl' as const, label: '二頭彎舉 Curl' },
            { key: 'press' as const, label: '過頭肩推 Press' },
          ] as const
        ).map((item) => {
          const active = exerciseKey === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectExercise(item.key)}
              className={`rounded-full py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-[#D4FF00] text-[#0A0A0B]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 3D 空間校準與標準站位引導快捷列 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#141416] px-3.5 py-2.5 text-[11px]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onStartCalibration}
            disabled={isCalibrating}
            className={`rounded-full px-3 py-1 font-semibold transition ${
              isCalibrating
                ? 'bg-[#D4FF00]/25 text-[#D4FF00]'
                : calibration
                  ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                  : 'bg-[#1C1C1F] text-zinc-200 hover:bg-[#D4FF00] hover:text-[#0A0A0B]'
            }`}
          >
            {isCalibrating ? '校準採樣中...' : calibration ? '重新 3 秒校準' : '3 秒體型校準'}
          </button>
          <button
            type="button"
            onClick={onToggleSilhouetteGuide}
            className={`rounded-full px-2.5 py-1 font-medium transition ${
              showSilhouetteGuide
                ? 'bg-[#1C1C1F] text-[#D4FF00]'
                : 'bg-[#1C1C1F]/60 text-zinc-500 hover:text-zinc-300'
            }`}
          >
            站位框 {showSilhouetteGuide ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-[10px]">
          <span
            className={`rounded-md px-1.5 py-0.5 font-bold ${
              metrics.using3DWorld
                ? 'bg-[#D4FF00]/15 text-[#D4FF00]'
                : 'bg-zinc-800 text-zinc-400'
            }`}
          >
            {metrics.using3DWorld ? '3D World' : '2D'}
          </span>
          {calibration && (
            <button
              type="button"
              onClick={onClearCalibration}
              title={`已套用個人校準（股脛比 ${calibration.femurTibiaRatio}、軀幹上限 ${calibration.adjustedSquatTorsoMax}°），點擊清除`}
              className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300 hover:bg-red-500/20 hover:text-red-300"
            >
              股脛 {calibration.femurTibiaRatio} · 限 {calibration.adjustedSquatTorsoMax}° ×
            </button>
          )}
        </div>
      </div>

      {/* ========================== 分頁 A：核心訓練監控模式 ========================== */}
      {activeTab === 'coach' ? (
        <>
          {/* 核心計數 + 半圓角度儀表 + 即時姿勢回饋 */}
          <section className="flex flex-col gap-5 rounded-3xl bg-[#141416] p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold tracking-widest text-zinc-500 uppercase">
                  COMPLETED REPS
                </div>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <span className="font-display text-7xl font-extrabold leading-none tracking-tight text-white">
                    {feedback.repCount}
                  </span>
                  <span className="text-sm font-medium text-zinc-400">次</span>
                </div>
              </div>

              <div className="flex flex-col items-end gap-2">
                {/* 自然語意狀態膠囊 */}
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${
                    feedback.warnings.length > 0
                      ? 'bg-[#FF453A]/15 text-[#FF453A]'
                      : feedback.stage === 'IDLE'
                        ? 'bg-[#1C1C1F] text-zinc-300'
                        : 'bg-[#D4FF00]/15 text-[#D4FF00]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      feedback.warnings.length > 0
                        ? 'bg-[#FF453A]'
                        : feedback.stage === 'IDLE'
                          ? 'bg-zinc-400'
                          : 'bg-[#D4FF00]'
                    }`}
                  />
                  {naturalStageText}
                </span>

                <button
                  type="button"
                  onClick={onReset}
                  title="重置本次動作計數 (R)"
                  className="flex items-center gap-1 rounded-full bg-[#1C1C1F] px-2.5 py-1 text-[11px] font-medium text-zinc-400 transition hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  歸零
                </button>
              </div>
            </div>

            {/* 半圓角度儀表弧線 */}
            <AngleRadialGauge
              exerciseKey={exerciseKey}
              primaryAngle={feedback.primaryAngle}
              progress={feedback.progress}
              isFormValid={feedback.isFormValid}
            />

            {/* 輔助生物力學數值列 */}
            <div className={`grid gap-2.5 ${isCurl || isPress ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <div className="flex items-center justify-between rounded-2xl bg-[#1C1C1F] px-4 py-3">
                <span className="text-xs text-zinc-400">{secondaryName}</span>
                <span className="font-display text-2xl font-bold text-white">
                  {feedback.secondaryAngle !== null
                    ? `${feedback.secondaryAngle.toFixed(0)}°`
                    : '--°'}
                </span>
              </div>

              {isCurl && (
                <div className="flex items-center justify-between rounded-2xl bg-[#1C1C1F] px-4 py-3">
                  <span className="text-xs text-zinc-400">軀幹直立</span>
                  <span className="font-display text-2xl font-bold text-white">
                    {feedback.extraAngle !== null && feedback.extraAngle !== undefined
                      ? `${feedback.extraAngle.toFixed(0)}°`
                      : '--°'}
                  </span>
                </div>
              )}

              {isPress && (
                <div className="flex items-center justify-between rounded-2xl bg-[#1C1C1F] px-4 py-3">
                  <span className="text-xs text-zinc-400">垂直偏移</span>
                  <span className="font-display text-2xl font-bold text-white">
                    {feedback.extraAngle !== null && feedback.extraAngle !== undefined
                      ? `${feedback.extraAngle.toFixed(0)}%`
                      : '--%'}
                  </span>
                </div>
              )}
            </div>

            {/* 即時姿勢回饋條 */}
            <div
              className={`flex items-center gap-2.5 rounded-2xl px-4 py-3 text-xs font-semibold transition ${
                feedback.warnings.length > 0
                  ? 'bg-[#FF453A]/15 text-[#FF453A]'
                  : feedback.stage === 'IDLE'
                    ? 'bg-[#1C1C1F] text-zinc-300'
                    : 'bg-[#D4FF00]/12 text-[#D4FF00]'
              }`}
            >
              {feedback.warnings.length > 0 ? (
                <>
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{feedback.warnings[0].messageZh}</span>
                </>
              ) : feedback.stage === 'IDLE' ? (
                <span>
                  {isSquat
                    ? '請自然站直面對或側對鏡頭準備開始'
                    : isPress
                      ? '請將雙手舉至肩膀高度預備開始'
                      : '請自然垂放手臂準備開始'}
                </span>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>姿勢標準，請維持穩定呼吸與節奏</span>
                </>
              )}
            </div>
          </section>

          {/* 動作評分紀錄與教練回饋 */}
          <RepHistoryPanel
            exerciseKey={exerciseKey}
            records={repRecords}
            onClearRecords={onClearRepRecords}
            onSeekVideo={hasUploadedVideo ? onSeekVideo : undefined}
          />
        </>
      ) : (
        /* ========================== 分頁 B：影像處理實驗室 (CV Lab) ========================== */
        <section className="flex flex-col gap-5">
          {/* 效能與追蹤摘要 */}
          <div className="rounded-3xl bg-[#141416] p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-white">影像處理實驗室 · CV Lab</h2>
                <p className="text-[11px] text-zinc-500">
                  Gaussian + YUV-CLAHE 消融控制與即時量化數據
                </p>
              </div>
              <span className="rounded-full bg-[#1C1C1F] px-3 py-1 font-display text-sm font-bold text-[#D4FF00]">
                {metrics.fps.toFixed(1)} FPS
              </span>
            </div>

            {/* 前處理獨立開關 */}
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Sparkles className="h-3.5 w-3.5 text-[#D4FF00]" />
                前處理耗時 {metrics.preprocessMs.toFixed(1)} ms
              </span>
              <button
                type="button"
                onClick={onToggleAllPreprocess}
                className="text-[11px] font-semibold text-[#D4FF00] hover:underline"
              >
                一鍵全開 / 全關
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <button
                type="button"
                onClick={onToggleGaussian}
                className={`rounded-2xl py-2.5 font-semibold transition ${
                  preprocessConfig.enableGaussian
                    ? 'bg-[#D4FF00] text-[#0A0A0B]'
                    : 'bg-[#1C1C1F] text-zinc-400 hover:text-white'
                }`}
              >
                高斯降噪
              </button>
              <button
                type="button"
                onClick={onToggleClahe}
                className={`rounded-2xl py-2.5 font-semibold transition ${
                  preprocessConfig.enableClahe
                    ? 'bg-[#D4FF00] text-[#0A0A0B]'
                    : 'bg-[#1C1C1F] text-zinc-400 hover:text-white'
                }`}
              >
                YUV-CLAHE
              </button>
              <button
                type="button"
                onClick={onToggleSplitView}
                className={`flex items-center justify-center gap-1 rounded-2xl py-2.5 font-semibold transition ${
                  preprocessConfig.splitView
                    ? 'bg-white text-[#0A0A0B]'
                    : 'bg-[#1C1C1F] text-zinc-400 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                分割對比
              </button>
            </div>

            {/* CLAHE ClipLimit 滑桿 */}
            <div className="mt-4 flex items-center gap-3 text-xs">
              <span className="shrink-0 text-zinc-400">
                CLAHE 上限{' '}
                <strong className="font-display text-sm text-white">
                  {preprocessConfig.claheClipLimit.toFixed(1)}
                </strong>
              </span>
              <input
                type="range"
                min={1.0}
                max={5.0}
                step={0.5}
                value={preprocessConfig.claheClipLimit}
                onChange={(e) => onChangeClipLimit(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-[#D4FF00]"
              />
            </div>

            {/* Raw vs Preprocessed 關節可見度與 EMA 抑抖對比 */}
            <div className="mt-4 rounded-2xl bg-[#1C1C1F] p-4 text-[11px]">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold text-zinc-200">核心關節平均可見度對比</span>
                <span
                  className={`font-display text-sm font-bold ${
                    visDiff >= 0 ? 'text-[#D4FF00]' : 'text-[#FF453A]'
                  }`}
                >
                  {visDiff >= 0 ? `+${visDiffPct}%` : `${visDiffPct}%`}
                </span>
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-14 text-zinc-400">原始 RAW</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#2A2A2E]">
                    <div
                      style={{ width: `${Math.round(metrics.rawCoreVis * 100)}%` }}
                      className="h-full bg-zinc-400"
                    />
                  </div>
                  <span className="w-9 text-right font-display text-xs text-zinc-300">
                    {metrics.rawCoreVis.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="w-14 text-[#D4FF00]">前處理後</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#2A2A2E]">
                    <div
                      style={{ width: `${Math.round(metrics.preprocCoreVis * 100)}%` }}
                      className="h-full bg-[#D4FF00]"
                    />
                  </div>
                  <span className="w-9 text-right font-display text-xs font-bold text-[#D4FF00]">
                    {metrics.preprocCoreVis.toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/5 pt-3 text-[10px]">
                <div>
                  <span className="text-zinc-500">低信心幀比例 (&lt;0.6)</span>
                  <div className="mt-0.5 font-display text-base font-bold text-white">
                    {metrics.lowConfRatioPct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <span className="text-zinc-500">EMA 濾波抑抖</span>
                  <div className="mt-0.5 font-display text-base font-bold text-[#D4FF00]">
                    {metrics.rawJitterPx.toFixed(1)}→{metrics.jitterPx.toFixed(1)}px (-
                    {jitterReductionPct.toFixed(0)}%)
                  </div>
                </div>
              </div>
            </div>

            {/* 偵測側別與進階選項 */}
            <div className="mt-4 flex items-center justify-between gap-2 text-xs">
              <span className="text-zinc-400">偵測側別模式</span>
              <select
                aria-label="偵測側別模式"
                value={sideMode}
                onChange={(e) => onChangeSideMode(e.target.value as SideMode)}
                className="rounded-xl bg-[#1C1C1F] px-3 py-1.5 text-xs font-medium text-white outline-none"
              >
                <option value="auto">單側自適應</option>
                <option value="left">鎖定左側</option>
                <option value="right">鎖定右側</option>
              </select>
            </div>

            {isCurl && (
              <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-400">彎舉計數時機</span>
                <button
                  type="button"
                  onClick={onToggleCurlCountOnPeak}
                  className="rounded-xl bg-[#1C1C1F] px-3 py-1.5 text-xs font-semibold text-[#D4FF00] hover:bg-[#27272A]"
                >
                  {curlCountOnPeak ? '頂點收縮即計數' : '完整離心下放計數'}
                </button>
              </div>
            )}
          </div>

          {/* 即時亮度直方圖與角度軌跡折線圖 */}
          <div className="flex flex-col gap-4 rounded-3xl bg-[#141416] p-6">
            <LuminanceHistogram
              data={histogramData}
              claheEnabled={preprocessConfig.enableClahe}
            />
            <AngleTrendChart exerciseKey={exerciseKey} history={angleHistory} />
          </div>

          {/* 實驗資料匯出按鈕群 */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <button
              type="button"
              onClick={onSnapshot}
              className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#141416] py-3 font-semibold text-zinc-200 transition hover:bg-[#1C1C1F] hover:text-white"
            >
              <Camera className="h-4 w-4 text-[#D4FF00]" />
              下載對比截圖
            </button>
            <button
              type="button"
              onClick={onToggleLogging}
              className={`flex items-center justify-center gap-1.5 rounded-2xl py-3 font-semibold transition ${
                isLogging
                  ? 'bg-[#FF453A] text-white'
                  : 'bg-[#141416] text-zinc-200 hover:bg-[#1C1C1F] hover:text-white'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              {isLogging ? `停止並匯出 (${loggedCount})` : '錄製實驗 CSV'}
            </button>
          </div>
        </section>
      )}

      {/* 底部極簡媒體控制與主要「結束訓練」行動按鈕 */}
      <footer className="mt-auto flex flex-col gap-3 pt-1">
        <div className="grid grid-cols-3 gap-2 text-xs">
          <button
            type="button"
            onClick={onTogglePause}
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#141416] py-2.5 font-medium text-zinc-300 transition hover:bg-[#1C1C1F] hover:text-white"
          >
            {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {isPaused ? '繼續' : '暫停'}
          </button>

          {hasUploadedVideo ? (
            <button
              type="button"
              onClick={onUseLiveCamera}
              className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#1C1C1F] py-2.5 font-medium text-[#D4FF00]"
            >
              <Video className="h-3.5 w-3.5" />
              切回鏡頭
            </button>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#141416] py-2.5 font-medium text-zinc-300 transition hover:bg-[#1C1C1F] hover:text-white"
            >
              <Film className="h-3.5 w-3.5" />
              本地影片
            </button>
          )}

          <button
            type="button"
            onClick={onToggleCameraFacing}
            title="切換前/後鏡頭"
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#141416] py-2.5 font-medium text-zinc-300 transition hover:bg-[#1C1C1F] hover:text-white"
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
            翻轉鏡頭
          </button>
        </div>

        <button
          type="button"
          onClick={onFinishWorkout}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-[#D4FF00] py-3.5 text-sm font-bold tracking-wide text-[#0A0A0B] transition hover:brightness-95 active:scale-[0.99]"
        >
          <Flag className="h-4 w-4" />
          結束訓練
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
      </footer>
    </aside>
  );
};
