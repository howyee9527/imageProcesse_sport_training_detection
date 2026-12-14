/**
 * 互動式 AI 語音教練即時字幕氣泡（VoiceCaptionBubble）。
 *
 * 顯示目前語音教練正在播報的繁體中文台詞與類別徽章（姿勢糾正 / 動作指引 / 計數播報 / 教練鼓勵），
 * 方便無聲環境練習或上台投影報告演示時即時檢視語音反饋。
 */

import React from 'react';
import { AlertTriangle, MessageSquareText, Sparkles, Volume2 } from 'lucide-react';
import type { VoiceCaption, VoiceCategory } from '../utils/speechCoach';

interface VoiceCaptionBubbleProps {
  caption: VoiceCaption | null;
  voiceEnabled: boolean;
}

const CATEGORY_META: Record<
  VoiceCategory,
  {
    label: string;
    badgeClass: string;
    borderClass: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  error: {
    label: '姿勢糾正',
    badgeClass: 'bg-[#FF453A]/20 text-[#FF453A]',
    borderClass: 'border-[#FF453A]/40',
    Icon: AlertTriangle,
  },
  rep: {
    label: '計數播報',
    badgeClass: 'bg-[#D4FF00]/20 text-[#D4FF00]',
    borderClass: 'border-[#D4FF00]/40',
    Icon: Volume2,
  },
  guidance: {
    label: '動作指引',
    badgeClass: 'bg-[#D4FF00]/20 text-[#D4FF00]',
    borderClass: 'border-[#D4FF00]/35',
    Icon: MessageSquareText,
  },
  encourage: {
    label: '教練鼓勵',
    badgeClass: 'bg-sky-400/20 text-sky-300',
    borderClass: 'border-sky-400/35',
    Icon: Sparkles,
  },
};

export const VoiceCaptionBubble: React.FC<VoiceCaptionBubbleProps> = ({
  caption,
  voiceEnabled,
}) => {
  if (!voiceEnabled || !caption) return null;

  const meta = CATEGORY_META[caption.category];
  const Icon = meta.Icon;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute top-20 left-1/2 z-20 w-[min(92%,460px)] -translate-x-1/2 px-2 lg:top-6"
    >
      <div
        className={`flex items-center gap-2.5 rounded-2xl border ${meta.borderClass} bg-[#141416]/90 px-3.5 py-2.5 text-white shadow-xl backdrop-blur-xl transition-all duration-200`}
      >
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
        >
          <Icon className="h-3 w-3" />
          <span>{meta.label}</span>
        </span>

        <p className="min-w-0 flex-1 text-xs font-medium leading-snug text-zinc-100 sm:text-sm">
          {caption.text}
        </p>

        {caption.isSpeaking && (
          <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
            <span className="h-2.5 w-0.5 animate-pulse rounded-full bg-[#D4FF00]" />
            <span className="h-3.5 w-0.5 animate-pulse rounded-full bg-[#D4FF00] [animation-delay:120ms]" />
            <span className="h-2 w-0.5 animate-pulse rounded-full bg-[#D4FF00] [animation-delay:240ms]" />
          </span>
        )}
      </div>
    </div>
  );
};
