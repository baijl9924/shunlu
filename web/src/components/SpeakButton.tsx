import { Capacitor } from '@capacitor/core';
import { QueueStrategy, TextToSpeech } from '@capacitor-community/text-to-speech';
import { Square, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';

function hasNativeTts(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('TextToSpeech');
}

/** 无障碍语音播报按钮（新版 Android APK 优先调起系统原生 TTS 引擎，网页与旧版 APK 平滑回退 Web Speech API 并带静音卡死兜底） */
export default function SpeakButton({ text, label = '语音播报', className = '' }: { text: string; label?: string; className?: string }) {
  const { toast } = useApp();
  const [speaking, setSpeaking] = useState(false);
  const timerRef = useRef<number | null>(null);
  const runIdRef = useRef(0);

  function clearWatchdog() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function stopPlayback() {
    runIdRef.current += 1;
    clearWatchdog();
    if (hasNativeTts()) {
      void TextToSpeech.stop().catch(() => {});
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }

  useEffect(() => {
    setSpeaking(false);
    return () => {
      stopPlayback();
    };
  }, [text]);

  function speakWeb(runId: number) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeaking(false);
      toast('当前浏览器暂不支持语音播报，建议使用系统浏览器或手机读屏');
      return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.96;
    const voices = synth.getVoices?.() || [];
    const zhVoice = voices.find((v) => v.lang.toLowerCase().startsWith('zh'));
    if (zhVoice) u.voice = zhVoice;

    let started = false;
    u.onstart = () => {
      if (runIdRef.current !== runId) return;
      started = true;
      clearWatchdog();
    };
    u.onend = () => {
      if (runIdRef.current !== runId) return;
      clearWatchdog();
      setSpeaking(false);
    };
    u.onerror = () => {
      if (runIdRef.current !== runId) return;
      clearWatchdog();
      setSpeaking(false);
      if (!started) toast('当前浏览器内核暂不支持语音播报，可改用系统浏览器或手机读屏');
    };
    setSpeaking(true);
    synth.speak(u);

    // 微信内置浏览器/部分国产 WebView 中 speechSynthesis 存在但无中文引擎，会静默无声且不触发 onend
    timerRef.current = window.setTimeout(() => {
      if (runIdRef.current !== runId) return;
      if (!started && !synth.speaking) {
        synth.cancel();
        setSpeaking(false);
        toast('当前浏览器内核暂不支持语音播报，可改用系统浏览器或手机读屏');
      }
    }, 1500);
  }

  async function toggle() {
    if (speaking) {
      stopPlayback();
      return;
    }
    const runId = ++runIdRef.current;
    clearWatchdog();

    if (hasNativeTts()) {
      setSpeaking(true);
      try {
        await TextToSpeech.stop().catch(() => {});
        if (runIdRef.current !== runId) return;
        await TextToSpeech.speak({
          text,
          lang: 'zh-CN',
          rate: 0.96,
          pitch: 1.0,
          volume: 1.0,
          category: 'playback',
          queueStrategy: QueueStrategy.Flush,
        });
        if (runIdRef.current === runId) setSpeaking(false);
        return;
      } catch {
        if (runIdRef.current !== runId) return;
        // 系统未安装中文语音包或原生引擎不可用时回退 Web Speech API
        speakWeb(runId);
        return;
      }
    }

    speakWeb(runId);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={speaking}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-medium transition active:scale-95 ${
        speaking ? 'border-brand bg-brand text-white' : 'border-brand/20 bg-brand-soft text-brand'
      } ${className}`}
    >
      {speaking ? <Square className="h-3.5 w-3.5 fill-current" /> : <Volume2 className="h-3.5 w-3.5" />}
      <span>{speaking ? '停止播报' : label}</span>
    </button>
  );
}
