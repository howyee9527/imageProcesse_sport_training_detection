/**
 * 動作紀錄與即時改善建議面板（RepHistoryPanel）。
 *
 * 記錄每次完整動作與半程未達標嘗試：
 * - 即時呈現綜合標準率與最新改善建議
 * - 列出每一下動作的極值關節角度、輔助偏離角、耗時與具體繁體中文改善建議
 * - 本地影片模式下標記影片秒數，點擊紀錄即可直接跳轉至該時間點檢視錯誤姿勢。
 */

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Lightbulb,
  PlayCircle,
  Trash2,
  XCircle,
} from 'lucide-react';
import { WARNINGS } from '../config/constants';
import type { ExerciseKey, RepRecord } from '../types/fitness';

interface RepHistoryPanelProps {
  exerciseKey: ExerciseKey;
  records: RepRecord[];
  onClearRecords: () => void;
  onSeekVideo?: (timeSec: number) => void;
}

function formatVideoTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

export const RepHistoryPanel: React.FC<RepHistoryPanelProps> = ({
  exerciseKey,
  records,
  onClearRecords,
  onSeekVideo,
}) => {
  const isSquat = exerciseKey === 'squat';
  const isPress = exerciseKey === 'press';

  const summary = useMemo(() => {
    const completed = records.filter((r) => r.isCompleted);
    const excellent = completed.filter((r) => r.quality === 'excellent');
    const incomplete = records.filter((r) => !r.isCompleted);
    const standardRate =
      completed.length > 0 ? Math.round((excellent.length / completed.length) * 100) : null;

    // 統計最常發生的錯誤代碼
    const issueFreq = new Map<string, number>();
    for (const rec of records) {
      for (const code of rec.issueCodes) {
        issueFreq.set(code, (issueFreq.get(code) ?? 0) + 1);
      }
    }
    let topIssueCode: string | null = null;
    let topCount = 0;
    for (const [code, count] of issueFreq.entries()) {
      if (count > topCount) {
        topIssueCode = code;
        topCount = count;
      }
    }

    const overallAdvice =
      records.length === 0
        ? '完成第一次動作後，系統將自動記錄極值角度、耗時並提供即時姿勢改善建議。'
        : topIssueCode && WARNINGS[topIssueCode]
          ? `最常出現問題（${topCount} 次）：${WARNINGS[topIssueCode].messageZh}。建議：${WARNINGS[topIssueCode].adviceZh}`
          : '目前所有已完成動作皆符合標準規範，請繼續保持穩定呼吸與控制節奏！';

    return {
      completedCount: completed.length,
      incompleteCount: incomplete.length,
      standardRate,
      overallAdvice,
    };
  }, [records]);

  const latestRecord = records[0] ?? null;

  return (
    <div className="rounded-3xl bg-[#141416] p-6">
      <div className="mb-4 flex items-center justify-between">
        <span className="flex items-center gap-2 text-xs font-semibold tracking-wide text-zinc-200">
          <ClipboardList className="h-4 w-4 text-[#D4FF00]" />
          動作評分紀錄
          <span className="rounded-full bg-[#1C1C1F] px-2 py-0.5 font-display text-xs text-zinc-400">
            {records.length}
          </span>
        </span>
        {records.length > 0 && (
          <button
            type="button"
            onClick={onClearRecords}
            title="清空動作紀錄"
            className="flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition hover:text-[#FF453A]"
          >
            <Trash2 className="h-3 w-3" />
            清空
          </button>
        )}
      </div>

      {/* 綜合標準率與即時改善建議卡 */}
      <div className="rounded-2xl bg-[#1C1C1F] p-4">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="flex items-center gap-1.5 font-semibold text-white">
            <Lightbulb className="h-3.5 w-3.5 text-[#D4FF00]" />
            {latestRecord ? '最新教練回饋' : '動作教練總結'}
          </span>
          {summary.standardRate !== null && (
            <span className="rounded-full bg-[#D4FF00]/12 px-2.5 py-0.5 font-display text-xs font-bold tracking-wide text-[#D4FF00]">
              標準率 {summary.standardRate}%
            </span>
          )}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-300">
          {latestRecord ? latestRecord.adviceZh : summary.overallAdvice}
        </p>
        {records.length >= 2 && latestRecord && (
          <p className="mt-2.5 border-t border-white/5 pt-2 text-[11px] leading-relaxed text-zinc-500">
            {summary.overallAdvice}
          </p>
        )}
      </div>

      {/* 逐次動作歷史清單 */}
      {records.length > 0 && (
        <div className="mt-3.5 max-h-56 space-y-2.5 overflow-y-auto pr-1">
          {records.map((rec) => {
            const isExcellent = rec.quality === 'excellent';
            const isIncomplete = rec.quality === 'incomplete';
            const accentBar = isExcellent
              ? 'bg-[#D4FF00]'
              : isIncomplete
                ? 'bg-amber-400'
                : 'bg-[#FF453A]';

            return (
              <div
                key={rec.id}
                className="relative overflow-hidden rounded-2xl bg-[#1C1C1F] py-3 pr-3.5 pl-4 text-[11px]"
              >
                <span className={`absolute inset-y-2.5 left-1.5 w-1 rounded-full ${accentBar}`} />

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {isExcellent ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#D4FF00]" />
                    ) : isIncomplete ? (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FF453A]" />
                    )}
                    <span className="font-semibold text-white">
                      {rec.isCompleted ? `第 ${rec.repNumber} 下` : '半程未達標'}
                    </span>
                    <span className="text-[10px] text-zinc-500">
                      · {rec.activeSide === 'left' ? '左側' : '右側'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 font-display text-xs text-zinc-400">
                    <span className="flex items-center gap-0.5">
                      <Clock className="h-3 w-3" />
                      {rec.durationSec.toFixed(1)}s
                    </span>
                    {rec.videoTimeSec !== null && onSeekVideo ? (
                      <button
                        type="button"
                        onClick={() => onSeekVideo(rec.videoTimeSec!)}
                        title="跳轉至此影片時間點檢視"
                        className="flex items-center gap-0.5 rounded-full bg-[#D4FF00]/15 px-2 py-0.5 text-[11px] font-semibold text-[#D4FF00] hover:bg-[#D4FF00]/25"
                      >
                        <PlayCircle className="h-3 w-3" />
                        {formatVideoTime(rec.videoTimeSec)}
                      </button>
                    ) : (
                      <span>{rec.timestamp}</span>
                    )}
                  </div>
                </div>

                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
                  <span>
                    {isSquat ? '最低膝角' : isPress ? '最直肘角' : '最緊肘角'}{' '}
                    <strong className="font-display text-xs text-zinc-200">
                      {rec.peakPrimaryAngle.toFixed(0)}°
                    </strong>
                  </span>
                  <span>
                    {isSquat || isPress ? '最大軀幹傾角' : '最大大臂擺角'}{' '}
                    <strong className="font-display text-xs text-zinc-200">
                      {rec.maxSecondaryAngle.toFixed(0)}°
                    </strong>
                  </span>
                </div>

                <p className="mt-1.5 leading-snug text-zinc-300">{rec.adviceZh}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
