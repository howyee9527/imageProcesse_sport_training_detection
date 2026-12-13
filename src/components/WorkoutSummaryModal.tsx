/**
 * 訓練結算戰報彈窗（WorkoutSummaryModal）。
 *
 * 深色玻璃擬態（Glassmorphism）結算卡片，統計本次訓練：
 * 1. 各動作完成次數（深蹲 / 二頭肌彎舉 / 過頭肩推）與總完成次數
 * 2. 平均動作品質分數（0~100 分）與標準率
 * 3. 高頻錯誤姿勢提醒與對應改善建議
 * 4. 整合「匯出 CSV 實驗數據」按鈕與「重新開始訓練」控制。
 */

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  FileSpreadsheet,
  Flame,
  RotateCcw,
  Trophy,
  X,
} from 'lucide-react';
import { WARNINGS } from '../config/constants';
import type { ExerciseKey, RepQuality, RepRecord } from '../types/fitness';

interface WorkoutSummaryModalProps {
  isOpen: boolean;
  sessionRecords: RepRecord[];
  hasCsvFrames: boolean;
  csvFrameCount: number;
  onExportCsv: () => void;
  onClose: () => void;
  onRestartWorkout: () => void;
}

const QUALITY_SCORE_MAP: Record<RepQuality, number> = {
  excellent: 100,
  warning: 70,
  incomplete: 40,
};

const EXERCISE_ORDER: Array<{ key: ExerciseKey; label: string }> = [
  { key: 'squat', label: '深蹲 Squat' },
  { key: 'curl', label: '二頭肌彎舉 Curl' },
  { key: 'press', label: '過頭肩推 Press' },
];

export const WorkoutSummaryModal: React.FC<WorkoutSummaryModalProps> = ({
  isOpen,
  sessionRecords,
  hasCsvFrames,
  csvFrameCount,
  onExportCsv,
  onClose,
  onRestartWorkout,
}) => {
  const stats = useMemo(() => {
    const countsByExercise: Record<ExerciseKey, number> = {
      squat: 0,
      curl: 0,
      press: 0,
    };
    const issueCounter = new Map<string, number>();

    let scoreSum = 0;
    let completedCount = 0;
    let excellentCount = 0;

    for (const rec of sessionRecords) {
      scoreSum += QUALITY_SCORE_MAP[rec.quality];
      if (rec.isCompleted) {
        completedCount += 1;
        countsByExercise[rec.exerciseKey] += 1;
        if (rec.quality === 'excellent') {
          excellentCount += 1;
        }
      }
      for (const code of rec.issueCodes) {
        issueCounter.set(code, (issueCounter.get(code) ?? 0) + 1);
      }
    }

    const avgScore =
      sessionRecords.length > 0 ? Math.round(scoreSum / sessionRecords.length) : 0;
    const standardRate =
      completedCount > 0 ? Math.round((excellentCount / completedCount) * 100) : 0;

    const topIssues = Array.from(issueCounter.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([code, count]) => ({
        code,
        count,
        messageZh: WARNINGS[code]?.messageZh ?? code,
        adviceZh: WARNINGS[code]?.adviceZh ?? '請注意動作控制與核心穩定。',
      }));

    const grade =
      sessionRecords.length === 0
        ? '尚無紀錄'
        : avgScore >= 90
          ? 'S 級・完美控制'
          : avgScore >= 75
            ? 'A 級・穩定表現'
            : 'B 級・持續優化';

    return {
      countsByExercise,
      completedCount,
      avgScore,
      standardRate,
      topIssues,
      grade,
    };
  }, [sessionRecords]);

  if (!isOpen) return null;

  const canExportCsv = hasCsvFrames || sessionRecords.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-md sm:p-6">
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-cyan-400/35 bg-slate-900/85 shadow-2xl shadow-cyan-950/60 backdrop-blur-2xl">
        {/* 頂部結算標題列 */}
        <div className="flex items-center justify-between border-b border-slate-800/80 bg-slate-950/65 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400/25 to-emerald-400/25 text-cyan-300">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-white">訓練結算戰報</h2>
              <p className="text-[11px] text-slate-400">
                本次訓練動作次數、品質評分與高頻姿勢問題彙總
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="關閉戰報"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-300 hover:border-cyan-400/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 內容區 */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* 總完成數與平均動作品質分數 */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                <Flame className="h-4 w-4" />
                總有效完成次數
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-4xl font-black text-white tabular-nums">
                  {stats.completedCount}
                </span>
                <span className="text-xs text-slate-400">下</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                標準動作佔比：{stats.standardRate}%
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                <Award className="h-4 w-4" />
                平均動作品質分數
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-4xl font-black text-emerald-300 tabular-nums">
                  {stats.avgScore}
                </span>
                <span className="text-xs text-slate-400">/ 100</span>
              </div>
              <div className="mt-1 text-[11px] font-semibold text-amber-300">{stats.grade}</div>
            </div>
          </div>

          {/* 各動作完成次數明細 */}
          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-3.5">
            <div className="mb-2.5 text-xs font-bold text-slate-200">各動作完成次數統計</div>
            <div className="grid grid-cols-3 gap-2">
              {EXERCISE_ORDER.map((item) => (
                <div
                  key={item.key}
                  className="rounded-xl border border-slate-800 bg-slate-900/75 px-3 py-2.5 text-center"
                >
                  <div className="text-[11px] text-slate-400">{item.label}</div>
                  <div className="mt-1 font-mono text-2xl font-black text-cyan-300 tabular-nums">
                    {stats.countsByExercise[item.key]}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 高頻錯誤提醒 */}
          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-200">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              高頻錯誤姿勢提醒
            </div>
            {stats.topIssues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-3 py-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  {sessionRecords.length === 0
                    ? '本次尚未累積完整動作次數，建議完成數下後再檢視戰報。'
                    : '太棒了！本次訓練全程動作標準，無高頻姿勢錯誤。'}
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                {stats.topIssues.map((issue) => (
                  <div
                    key={issue.code}
                    className="rounded-xl border border-red-500/30 bg-red-950/20 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-red-200">{issue.messageZh}</span>
                      <span className="rounded-full bg-red-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-red-300">
                        出現 {issue.count} 次
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-300">{issue.adviceZh}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 底部操作列 */}
        <div className="flex flex-col gap-2 border-t border-slate-800/80 bg-slate-950/75 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={!canExportCsv}
            onClick={onExportCsv}
            className="flex items-center justify-center gap-1.5 rounded-2xl border border-emerald-500/60 bg-emerald-500/20 px-4 py-2.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileSpreadsheet className="h-4 w-4" />
            {hasCsvFrames
              ? `匯出 CSV 實驗數據 (${csvFrameCount} 幀)`
              : '匯出 CSV 實驗數據'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRestartWorkout}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:text-white sm:flex-initial"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              新訓練
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-2xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-5 py-2.5 text-xs font-black text-slate-950 shadow-lg shadow-cyan-500/20 hover:brightness-110 sm:flex-initial"
            >
              繼續訓練
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
