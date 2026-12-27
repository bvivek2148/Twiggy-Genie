import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudRain,
  CloudSun,
  Copy,
  Headphones,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Sun,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import { api, streamGenieChat } from '../lib/api';
import type {
  CartSummary,
  ChatMessage,
  OrderPreview,
  OrderRecord,
  PreferenceMemory,
  SmartSuggestionContext,
  TimeSlot,
  ToolTraceEntry,
  UserProfile,
  WeatherCondition,
} from '../shared/types';

interface GenieChatProps {
  user: UserProfile;
  messages: ChatMessage[];
  preferences: PreferenceMemory | null;
  hasCartItems?: boolean;
  hasPreview?: boolean;
  pendingPrompt?: string | null;
  onConsumePendingPrompt?: () => void;
  onMessagesChange: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onCartUpdated: (cart: CartSummary) => void;
  onPreviewReady: (preview: OrderPreview | null) => void;
  onOrderUpdated: (order: OrderRecord) => void;
  onClearChat: () => void;
}

type VoiceState = 'idle' | 'listening' | 'processing' | 'speaking';
type VoiceLang = 'en-IN' | 'hi-IN';

function renderInlineMarkdown(line: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-stone-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="font-mono text-[12px] bg-stone-200/70 text-stone-900 px-1 py-0.5 rounded"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
    idx += 1;
  }
  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

function RichReply({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let listKind: 'ul' | 'ol' | null = null;

  const flushList = (keyIdx: number) => {
    if (listItems.length === 0) return;
    if (listKind === 'ol') {
      blocks.push(
        <ol key={`ol-${keyIdx}`} className="list-decimal pl-5 space-y-1">
          {listItems.map((item, i) => (
            <li key={i}>{renderInlineMarkdown(item, `ol-${keyIdx}-${i}`)}</li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul key={`ul-${keyIdx}`} className="list-disc pl-5 space-y-1">
          {listItems.map((item, i) => (
            <li key={i}>{renderInlineMarkdown(item, `ul-${keyIdx}-${i}`)}</li>
          ))}
        </ul>
      );
    }
    listItems = [];
    listKind = null;
  };

  lines.forEach((rawLine, i) => {
    const trimmed = rawLine.trim();
    const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    const numMatch = /^\d+\.\s+(.+)$/.exec(trimmed);

    if (bulletMatch) {
      if (listKind === 'ol') flushList(i);
      listKind = 'ul';
      listItems.push(bulletMatch[1]);
    } else if (numMatch) {
      if (listKind === 'ul') flushList(i);
      listKind = 'ol';
      listItems.push(numMatch[1]);
    } else {
      flushList(i);
      if (trimmed.length === 0) {
        blocks.push(<div key={`sp-${i}`} className="h-1.5" />);
      } else {
        const headingMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
        if (headingMatch) {
          blocks.push(
            <p key={`h-${i}`} className="font-semibold text-stone-900">
              {renderInlineMarkdown(headingMatch[1], `h-${i}`)}
            </p>
          );
        } else {
          blocks.push(<p key={`p-${i}`}>{renderInlineMarkdown(rawLine, `p-${i}`)}</p>);
        }
      }
    }
  });
  flushList(lines.length);

  return <div className="space-y-1 text-sm text-stone-900 leading-relaxed">{blocks}</div>;
}

interface SpeechRecResultItem {
  transcript: string;
}

interface SpeechRecResult {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecResultItem;
}

interface SpeechRecEvent {
  resultIndex?: number;
  results: ArrayLike<SpeechRecResult>;
}

interface SpeechRecErrorEvent {
  error?: string;
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort?: () => void;
  onresult: ((ev: SpeechRecEvent) => void) | null;
  onerror: ((ev: SpeechRecErrorEvent) => void) | null;
  onend: (() => void) | null;
}

function formatForSpeech(raw: string): string {
  let cleaned = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_`>~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/₹\s?([\d,]+(?:\.\d+)?)/g, (_m, amt: string) => `${amt.replace(/,/g, '')} rupees`)
    .replace(/\bCNF-[A-Z0-9-]+\b/gi, 'your confirmation code')
    .replace(/\bORD-[A-Z0-9-]+\b/gi, 'your order number')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > 420) {
    const slice = cleaned.slice(0, 420);
    const lastStop = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
    cleaned = lastStop > 180 ? slice.slice(0, lastStop + 1) : `${slice}...`;
  }
  return cleaned;
}

function pickVoice(lang: VoiceLang): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const exact = voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase());
  if (exact) return exact;
  const prefix = lang.split('-')[0].toLowerCase();
  const sameLang = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
  if (sameLang) return sameLang;
  if (lang === 'en-IN') {
    const enVoice = voices.find((v) => v.lang.toLowerCase().startsWith('en'));
    if (enVoice) return enVoice;
  }
  return null;
}

function WeatherIcon({ condition }: { condition: WeatherCondition }) {
  if (condition === 'rainy') return <CloudRain className="w-3.5 h-3.5 text-sky-700 shrink-0" />;
  if (condition === 'hot') return <Sun className="w-3.5 h-3.5 text-orange-700 shrink-0" />;
  if (condition === 'cool') return <Wind className="w-3.5 h-3.5 text-slate-600 shrink-0" />;
  return <CloudSun className="w-3.5 h-3.5 text-amber-700 shrink-0" />;
}

function sourceLabel(source: SmartSuggestionContext['weather_source']): string {
  if (source === 'live') return 'Live';
  if (source === 'preset') return 'Preset';
  return 'Seasonal';
}

function ToolTraceRow({ trace }: { trace: ToolTraceEntry }) {
  const [open, setOpen] = useState(false);

  const statusText =
    trace.status === 'blocked'
      ? 'Blocked'
      : trace.status === 'error'
      ? 'Error'
      : 'OK';

  const statusColor =
    trace.status === 'blocked'
      ? 'text-amber-800'
      : trace.status === 'error'
      ? 'text-red-700'
      : 'text-green-800';

  return (
    <div className="border-b border-stone-200 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full py-2 px-3 flex items-center justify-between gap-3 text-left hover:bg-stone-100/70 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          )}
          <span className="font-mono text-xs font-medium text-stone-900 shrink-0">{trace.tool_name}</span>
          <span className="text-xs text-stone-500 truncate">{trace.result_summary}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0 text-xs font-mono tabular-nums">
          <span className={statusColor}>{statusText}</span>
          <span aria-hidden="true" className="text-stone-300">·</span>
          <span className="text-stone-500">{trace.duration_ms}ms</span>
        </div>
      </button>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2 text-xs bg-stone-50">
          {trace.guardrail_note && (
            <p className="text-stone-700 flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-green-700 shrink-0 mt-0.5" />
              <span>{trace.guardrail_note}</span>
            </p>
          )}
          <div>
            <p className="text-stone-500 mb-1">Arguments</p>
            <pre className="font-mono text-[11px] text-stone-800 bg-white border border-stone-200 rounded p-2 overflow-x-auto">
              {JSON.stringify(trace.args, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function GenieChat({
  user,
  messages,
  preferences,
  hasCartItems = false,
  hasPreview = false,
  pendingPrompt,
  onConsumePendingPrompt,
  onMessagesChange,
  onCartUpdated,
  onPreviewReady,
  onOrderUpdated,
  onClearChat,
}: GenieChatProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [liveTraces, setLiveTraces] = useState<ToolTraceEntry[]>([]);
  const [activeToolName, setActiveToolName] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  // Weather & time-of-day intelligent suggestions state
  const [weatherOverride, setWeatherOverride] = useState<'auto' | WeatherCondition>('auto');
  const [timeSlotOverride, setTimeSlotOverride] = useState<'auto' | TimeSlot>('auto');
  const [smartContext, setSmartContext] = useState<SmartSuggestionContext | null>(null);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  // Web Speech API voice ordering state
  const [speakReplies, setSpeakReplies] = useState(false);
  const [handsFreeMode, setHandsFreeMode] = useState(false);
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('en-IN');
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const recRef = useRef<SpeechRecLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const noSpeechCountRef = useRef(0);
  const mountedRef = useRef(true);

  // Mutable refs so SpeechRecognition / SpeechSynthesis callbacks never read stale state
  const handsFreeRef = useRef(handsFreeMode);
  const speakRepliesRef = useRef(speakReplies);
  const voiceLangRef = useRef(voiceLang);
  const sendingRef = useRef(sending);
  const smartContextRef = useRef(smartContext);
  const sendMessageRef = useRef<(rawText: string) => Promise<void>>(async () => undefined);

  useEffect(() => {
    handsFreeRef.current = handsFreeMode;
  }, [handsFreeMode]);

  useEffect(() => {
    speakRepliesRef.current = speakReplies;
  }, [speakReplies]);

  useEffect(() => {
    voiceLangRef.current = voiceLang;
  }, [voiceLang]);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  useEffect(() => {
    smartContextRef.current = smartContext;
  }, [smartContext]);

  const speechRecSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  const speechSynthSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    clearRestartTimer();
    if (recRef.current) {
      const rec = recRef.current;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort ? rec.abort() : rec.stop();
      } catch {
        // ignore if already stopped
      }
      recRef.current = null;
    }
    setInterimTranscript('');
  }, [clearRestartTimer]);

  const stopSpeaking = useCallback(() => {
    if (speechSynthSupported) {
      window.speechSynthesis.cancel();
    }
    setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, [speechSynthSupported]);

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      handsFreeRef.current = false;
      stopRecognition();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [stopRecognition]);

  // Fetch smart weather + time-of-day suggestions
  useEffect(() => {
    let cancelled = false;
    setLoadingSuggestions(true);
    api
      .getSmartSuggestions(user.city, weatherOverride, timeSlotOverride)
      .then((ctx) => {
        if (!cancelled) setSmartContext(ctx);
      })
      .catch(() => {
        // keep previous context if transient error
      })
      .finally(() => {
        if (!cancelled) setLoadingSuggestions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user.city, weatherOverride, timeSlotOverride]);

  useEffect(() => {
    if (pendingPrompt) {
      setInput(pendingPrompt);
      onConsumePendingPrompt?.();
    }
  }, [pendingPrompt, onConsumePendingPrompt]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: streamingText || sending ? 'auto' : 'smooth' });
  }, [messages, streamingText, liveTraces, sending]);

  const startListening = useCallback(() => {
    if (!speechRecSupported || !mountedRef.current) {
      setVoiceNotice('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    if (sendingRef.current) return;

    clearRestartTimer();
    if (speechSynthSupported) {
      window.speechSynthesis.cancel();
    }
    stopRecognition();

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = voiceLangRef.current;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let finalAccum = '';

    rec.onresult = (ev) => {
      let interim = '';
      const startIdx = ev.resultIndex ?? 0;
      for (let i = startIdx; i < ev.results.length; i++) {
        const res = ev.results[i];
        const piece = res?.[0]?.transcript ?? '';
        if (res.isFinal) {
          finalAccum += ` ${piece}`;
        } else {
          interim += ` ${piece}`;
        }
      }
      setInterimTranscript(interim.trim());

      const cleanedFinal = finalAccum.trim();
      if (cleanedFinal) {
        noSpeechCountRef.current = 0;
        const lower = cleanedFinal.toLowerCase();

        // Voice control shortcuts
        if (/\b(stop listening|exit voice|voice off|turn off voice)\b/.test(lower)) {
          handsFreeRef.current = false;
          setHandsFreeMode(false);
          setVoiceNotice('Hands-free voice mode paused.');
          stopRecognition();
          stopSpeaking();
          setVoiceState('idle');
          return;
        }
        if (/\b(stop speaking|quiet|be quiet|chup)\b/.test(lower)) {
          stopSpeaking();
          setInterimTranscript('');
          return;
        }

        finalAccum = '';
        setInterimTranscript('');

        if (handsFreeRef.current) {
          stopRecognition();
          void sendMessageRef.current(cleanedFinal);
        } else {
          setInput((prev) => (prev ? `${prev.trim()} ${cleanedFinal}` : cleanedFinal));
        }
      }
    };

    rec.onerror = (ev) => {
      const code = ev?.error ?? '';
      if (code === 'aborted') return;

      if (code === 'no-speech') {
        if (handsFreeRef.current && mountedRef.current && !sendingRef.current) {
          noSpeechCountRef.current += 1;
          if (noSpeechCountRef.current <= 2) {
            setVoiceNotice('Didn’t catch that — listening again.');
            clearRestartTimer();
            restartTimerRef.current = window.setTimeout(() => {
              if (handsFreeRef.current && mountedRef.current && !sendingRef.current) {
                startListening();
              }
            }, 350);
            return;
          }
          handsFreeRef.current = false;
          setHandsFreeMode(false);
          setVoiceNotice('No speech detected. Click Voice Mode to resume.');
        }
      } else if (code === 'not-allowed' || code === 'service-not-allowed') {
        handsFreeRef.current = false;
        setHandsFreeMode(false);
        setVoiceNotice('Microphone permission was blocked by the browser.');
      } else if (code === 'audio-capture') {
        handsFreeRef.current = false;
        setHandsFreeMode(false);
        setVoiceNotice('No microphone detected on this device.');
      } else if (code) {
        setVoiceNotice(`Voice recognition error (${code}).`);
      }

      if (mountedRef.current && !sendingRef.current) {
        setVoiceState('idle');
      }
    };

    rec.onend = () => {
      recRef.current = null;
      setInterimTranscript('');
      if (!mountedRef.current || sendingRef.current) return;
      setVoiceState((prev) => (prev === 'listening' ? 'idle' : prev));
    };

    recRef.current = rec;
    setVoiceNotice(null);
    setVoiceState('listening');
    try {
      rec.start();
    } catch {
      recRef.current = null;
      setVoiceState('idle');
      setVoiceNotice('Could not start microphone. Please try again.');
    }
  }, [clearRestartTimer, speechRecSupported, speechSynthSupported, stopRecognition, stopSpeaking]);

  const speakAndMaybeResume = useCallback(
    (text: string) => {
      const resumeIfHandsFree = () => {
        if (!mountedRef.current) return;
        setVoiceState('idle');
        if (handsFreeRef.current && !sendingRef.current) {
          clearRestartTimer();
          restartTimerRef.current = window.setTimeout(() => {
            if (handsFreeRef.current && mountedRef.current && !sendingRef.current) {
              startListening();
            }
          }, 350);
        }
      };

      const spoken = formatForSpeech(text);
      if (!speakRepliesRef.current || !speechSynthSupported || !spoken) {
        resumeIfHandsFree();
        return;
      }

      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spoken);
      utter.lang = voiceLangRef.current;
      utter.rate = 1.02;
      const chosen = pickVoice(voiceLangRef.current);
      if (chosen) utter.voice = chosen;

      utter.onstart = () => {
        if (mountedRef.current) setVoiceState('speaking');
      };
      utter.onend = () => resumeIfHandsFree();
      utter.onerror = () => resumeIfHandsFree();

      setVoiceState('speaking');
      window.speechSynthesis.speak(utter);
    },
    [clearRestartTimer, speechSynthSupported, startListening]
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || sendingRef.current) return;

      stopRecognition();
      if (speechSynthSupported) window.speechSynthesis.cancel();

      setInput('');
      setError(null);
      setVoiceNotice(null);
      setSending(true);
      sendingRef.current = true;
      setLiveTraces([]);
      setStreamingText('');
      setActiveToolName(null);
      if (handsFreeRef.current || speakRepliesRef.current) {
        setVoiceState('processing');
      }

      const userMsg: ChatMessage = {
        id: `local_u_${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: new Date().toISOString(),
      };
      onMessagesChange((prev) => [...prev, userMsg]);

      let collectedTraces: ToolTraceEntry[] = [];
      let finalReplyText = '';
      let replyToSpeak = '';

      const ctx = smartContextRef.current;
      const weatherContext = ctx
        ? {
            condition: ctx.weather_condition,
            label: ctx.weather_label,
            temperature_c: ctx.temperature_c,
            time_slot: ctx.time_slot,
          }
        : undefined;

      try {
        await streamGenieChat(
          text,
          {
            onToolStart: (info) => {
              setActiveToolName(info.tool_name);
            },
            onToolResult: (trace) => {
              setActiveToolName(null);
              collectedTraces = [...collectedTraces, trace];
              setLiveTraces(collectedTraces);
            },
            onCartUpdated: (cart) => onCartUpdated(cart),
            onPreviewReady: (preview) => onPreviewReady(preview),
            onOrderUpdated: (order) => onOrderUpdated(order),
            onTextDelta: (delta) => {
              finalReplyText += delta;
              setStreamingText(finalReplyText);
            },
            onDone: (data) => {
              const assistantMsg: ChatMessage = {
                id: `local_a_${Date.now()}`,
                role: 'assistant',
                content: data.reply,
                timestamp: new Date().toISOString(),
                tool_traces: data.tool_traces,
                preview: data.preview,
                latency_ms: data.latency_ms,
              };
              onMessagesChange((prev) => [...prev, assistantMsg]);
              onCartUpdated(data.cart);
              if (data.preview) onPreviewReady(data.preview);
              if (data.placed_order) onOrderUpdated(data.placed_order);
              replyToSpeak = data.reply;
            },
            onError: (err) => {
              setError(err);
            },
          },
          weatherContext
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Genie failed to respond.');
      } finally {
        setSending(false);
        sendingRef.current = false;
        setStreamingText('');
        setLiveTraces([]);
        setActiveToolName(null);

        if (replyToSpeak && (speakRepliesRef.current || handsFreeRef.current)) {
          speakAndMaybeResume(replyToSpeak);
        } else if (handsFreeRef.current) {
          clearRestartTimer();
          restartTimerRef.current = window.setTimeout(() => {
            if (handsFreeRef.current && mountedRef.current && !sendingRef.current) {
              startListening();
            }
          }, 350);
        } else {
          setVoiceState('idle');
        }
      }
    },
    [
      clearRestartTimer,
      onCartUpdated,
      onMessagesChange,
      onOrderUpdated,
      onPreviewReady,
      speakAndMaybeResume,
      speechSynthSupported,
      startListening,
      stopRecognition,
    ]
  );

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const toggleSingleShotMic = () => {
    if (!speechRecSupported) {
      setVoiceNotice('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    if (voiceState === 'listening') {
      handsFreeRef.current = false;
      setHandsFreeMode(false);
      stopRecognition();
      setVoiceState('idle');
      return;
    }
    noSpeechCountRef.current = 0;
    startListening();
  };

  const toggleHandsFree = () => {
    if (!speechRecSupported) {
      setVoiceNotice('Hands-free voice requires Web Speech API (Chrome or Edge).');
      return;
    }
    if (handsFreeMode) {
      handsFreeRef.current = false;
      setHandsFreeMode(false);
      stopRecognition();
      stopSpeaking();
      setVoiceState('idle');
      setVoiceNotice(null);
      return;
    }
    handsFreeRef.current = true;
    setHandsFreeMode(true);
    speakRepliesRef.current = true;
    setSpeakReplies(true);
    noSpeechCountRef.current = 0;
    setVoiceNotice('Hands-free active — say “stop listening” anytime to pause.');
    if (!sendingRef.current && voiceState !== 'speaking') {
      startListening();
    }
  };

  const toggleSpeakReplies = () => {
    setSpeakReplies((prev) => {
      const next = !prev;
      speakRepliesRef.current = next;
      if (!next && speechSynthSupported) {
        window.speechSynthesis.cancel();
        setVoiceState((s) => (s === 'speaking' ? 'idle' : s));
      }
      return next;
    });
  };

  const usualDish = preferences?.top_dishes?.[0];

  const voiceStatusLabel =
    voiceState === 'listening'
      ? `Listening (${voiceLang === 'hi-IN' ? 'Hinglish' : 'English'})`
      : voiceState === 'processing'
      ? 'Genie is thinking'
      : voiceState === 'speaking'
      ? 'Speaking reply'
      : handsFreeMode
      ? 'Hands-free ready'
      : null;

  return (
    <div className="bg-white border border-stone-200 rounded-xl flex flex-col h-full overflow-hidden">
      {/* Chat header */}
      <div className="px-3.5 sm:px-5 py-3 border-b border-stone-200 flex items-center justify-between gap-2.5 flex-wrap">
        <div className="min-w-0">
          <h1 className="font-display font-semibold text-base text-stone-900 truncate">
            Genie Ordering Assistant
          </h1>
          <p className="text-xs text-stone-500 truncate">
            {user.city} · {user.diet}
            {user.allergens.length > 0 ? ` · no ${user.allergens.join(', ')}` : ''} · Same MCP tools
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          {(speechRecSupported || speechSynthSupported) && (
            <select
              aria-label="Voice language"
              value={voiceLang}
              onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}
              className="px-2 py-1.5 text-xs text-stone-700 bg-white border border-stone-200 rounded-lg focus:border-orange-700 focus:outline-none cursor-pointer"
            >
              <option value="en-IN">EN-IN</option>
              <option value="hi-IN">HI-IN</option>
            </select>
          )}

          {speechRecSupported && (
            <button
              type="button"
              onClick={toggleHandsFree}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                handsFreeMode
                  ? 'border-orange-700 bg-orange-700 text-white'
                  : 'border-stone-200 text-stone-700 hover:text-stone-900 hover:bg-stone-50'
              }`}
            >
              <Headphones className="w-3.5 h-3.5" />
              <span>{handsFreeMode ? 'Hands-Free On' : 'Voice Mode'}</span>
            </button>
          )}

          {voiceState === 'speaking' && (
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                if (handsFreeRef.current) {
                  clearRestartTimer();
                  restartTimerRef.current = window.setTimeout(() => {
                    if (handsFreeRef.current && mountedRef.current && !sendingRef.current) {
                      startListening();
                    }
                  }, 250);
                }
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-orange-800 bg-orange-50 border border-orange-200 rounded-lg flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop Speaking</span>
            </button>
          )}

          {speechSynthSupported && (
            <button
              type="button"
              onClick={toggleSpeakReplies}
              title={speakReplies ? 'Mute spoken replies' : 'Read Genie replies aloud'}
              aria-label={speakReplies ? 'Mute spoken replies' : 'Read Genie replies aloud'}
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                speakReplies
                  ? 'border-orange-200 bg-orange-50 text-orange-800'
                  : 'border-stone-200 text-stone-500 hover:text-stone-800'
              }`}
            >
              {speakReplies ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          )}

          <button
            type="button"
            onClick={onClearChat}
            disabled={sending || messages.length === 0}
            className="px-3 py-1.5 text-xs font-medium text-stone-600 hover:text-stone-900 border border-stone-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {/* Weather & Time-of-Day Context Bar */}
      <div className="px-3.5 sm:px-5 py-2 border-b border-stone-200 bg-stone-50/70 flex items-center justify-between gap-2 sm:gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-stone-700 min-w-0 flex-wrap">
          {smartContext ? (
            <>
              <WeatherIcon condition={smartContext.weather_condition} />
              <span className="font-mono font-medium text-stone-900 tabular-nums whitespace-nowrap">
                {Math.round(smartContext.temperature_c)}°C
              </span>
              <span className="text-stone-700 truncate">{smartContext.weather_label}</span>
              <span aria-hidden="true" className="text-stone-300">·</span>
              <span className="text-stone-600 whitespace-nowrap">{smartContext.meal_period}</span>
              <span aria-hidden="true" className="text-stone-300">·</span>
              <span className="text-stone-500 whitespace-nowrap">
                {loadingSuggestions ? 'Updating...' : sourceLabel(smartContext.weather_source)}
              </span>
            </>
          ) : (
            <span className="text-stone-500">Checking weather &amp; time in {user.city}...</span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Weather context"
            value={weatherOverride}
            onChange={(e) => setWeatherOverride(e.target.value as 'auto' | WeatherCondition)}
            className="px-2 py-1 text-xs text-stone-700 bg-white border border-stone-200 rounded-md focus:border-orange-700 focus:outline-none cursor-pointer"
          >
            <option value="auto">Weather: Auto</option>
            <option value="rainy">Rainy</option>
            <option value="hot">Hot</option>
            <option value="cool">Cool</option>
            <option value="pleasant">Pleasant</option>
          </select>

          <select
            aria-label="Time of day context"
            value={timeSlotOverride}
            onChange={(e) => setTimeSlotOverride(e.target.value as 'auto' | TimeSlot)}
            className="px-2 py-1 text-xs text-stone-700 bg-white border border-stone-200 rounded-md focus:border-orange-700 focus:outline-none cursor-pointer"
          >
            <option value="auto">Time: Auto</option>
            <option value="morning">Morning</option>
            <option value="afternoon">Afternoon</option>
            <option value="evening">Evening</option>
            <option value="night">Night</option>
          </select>
        </div>
      </div>

      {/* Scrollable conversation */}
      <div className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 sm:py-5 space-y-5">
        {messages.length === 0 && !sending && (
          <div className="py-5 max-w-2xl mx-auto space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-medium text-orange-700">
                {smartContext
                  ? `${smartContext.meal_period} in ${smartContext.city} · ${Math.round(smartContext.temperature_c)}°C ${smartContext.weather_label}`
                  : user.city}
              </p>
              <h2 className="font-display text-2xl font-bold text-stone-900 tracking-tight">
                {smartContext?.greeting ?? 'What sounds good right now?'}
              </h2>
              <p className="text-sm text-stone-600 leading-relaxed">
                {smartContext?.weather_note ??
                  'Order in English, Hinglish, or hands-free voice. Genie checks every dish against your profile, shows a live cart preview, and waits for your explicit “yes”.'}
              </p>
            </div>

            {usualDish && (
              <div className="p-3.5 sm:p-4 rounded-xl bg-stone-50 border border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                <div className="min-w-0">
                  <p className="text-xs text-stone-500">From your past orders</p>
                  <p className="text-sm font-medium text-stone-900 truncate">
                    {usualDish.dish_name} · {usualDish.restaurant_name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    sendMessage(`Order my usual: ${usualDish.dish_name} from ${usualDish.restaurant_name}`)
                  }
                  className="px-3 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  Reorder Usual
                </button>
              </div>
            )}

            {smartContext && smartContext.recommended_dishes.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-stone-500">
                    Picked for this weather &amp; time · Safe for {user.diet}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {smartContext.recommended_dishes.map((dish) => (
                    <button
                      key={dish.dish_id}
                      type="button"
                      onClick={() =>
                        sendMessage(
                          `Add ${dish.dish_name} from ${dish.restaurant_name} to my cart and show me the order preview.`
                        )
                      }
                      className="text-left p-3.5 bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/30 rounded-xl transition-colors cursor-pointer space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium text-stone-900 leading-snug">{dish.dish_name}</p>
                        <span className="font-mono text-xs font-semibold text-stone-900 tabular-nums shrink-0 pt-0.5">
                          ₹{dish.price}
                        </span>
                      </div>
                      <p className="text-xs text-stone-500 truncate">
                        {dish.restaurant_name} · {dish.veg_type === 'veg' ? 'Veg' : dish.veg_type === 'egg' ? 'Egg' : 'Non-veg'}
                      </p>
                      <p className="text-xs text-orange-800 pt-0.5">{dish.reason}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-medium text-stone-500">Quick prompts (English &amp; Hinglish)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(smartContext?.suggestions ?? []).map((item) => (
                  <button
                    key={item.prompt}
                    type="button"
                    onClick={() => sendMessage(item.prompt)}
                    className="text-left px-3.5 py-2.5 bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/40 rounded-lg transition-colors cursor-pointer"
                  >
                    <p className="text-xs font-medium text-stone-900">
                      {item.label}
                      {item.language === 'hinglish' ? ' · Hinglish' : ''}
                    </p>
                    <p className="text-xs text-stone-500 mt-0.5 line-clamp-1">{item.prompt}</p>
                  </button>
                ))}
              </div>
            </div>

            {!speechRecSupported && (
              <p className="text-xs text-stone-500">
                Hands-free Web Speech voice ordering works best in Chrome or Edge.
              </p>
            )}
          </div>
        )}

        {messages.map((msg) => {
          if (msg.role === 'system_event' && msg.order_event) {
            return (
              <div
                key={msg.id}
                className="mx-auto max-w-lg px-3.5 sm:px-4 py-2.5 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700 flex items-start sm:items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0 mt-0.5 sm:mt-0" />
                <span className="min-w-0 break-words leading-relaxed">
                  <span className="font-mono font-medium text-stone-900">{msg.order_event.order_id}</span>
                  {' · '}
                  {msg.order_event.status.replace(/_/g, ' ')} — {msg.order_event.note}
                </span>
              </div>
            );
          }

          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[92%] sm:max-w-[82%] bg-stone-900 text-white rounded-xl rounded-br-sm px-3.5 sm:px-4 py-2.5 sm:py-3 text-sm leading-relaxed break-words">
                  {msg.content}
                </div>
              </div>
            );
          }

          return (
            <div key={msg.id} className="flex flex-col items-start gap-2.5 max-w-[96%] sm:max-w-[90%] min-w-0">
              {msg.tool_traces && msg.tool_traces.length > 0 && (
                <div className="w-full min-w-0 rounded-lg border border-stone-200 bg-stone-50/60 overflow-hidden">
                  <div className="px-3 py-1.5 border-b border-stone-200 flex items-center justify-between gap-2 text-xs text-stone-500">
                    <span className="truncate">
                      Tool trace · {msg.tool_traces.length} call{msg.tool_traces.length === 1 ? '' : 's'}
                    </span>
                    {msg.latency_ms !== undefined && (
                      <span className="font-mono tabular-nums shrink-0">{(msg.latency_ms / 1000).toFixed(2)}s</span>
                    )}
                  </div>
                  {msg.tool_traces.map((t) => (
                    <ToolTraceRow key={t.id} trace={t} />
                  ))}
                </div>
              )}

              <div className="max-w-full min-w-0 overflow-hidden bg-stone-50 border border-stone-200 rounded-xl rounded-bl-sm px-3.5 sm:px-4 py-3 space-y-2 break-words">
                <RichReply text={msg.content} />
                <div className="pt-1.5 border-t border-stone-200/70 flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
                  <span className="font-mono tabular-nums">
                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(msg.content).catch(() => undefined);
                      setCopiedMsgId(msg.id);
                      window.setTimeout(() => setCopiedMsgId(null), 1500);
                    }}
                    className="inline-flex items-center gap-1 hover:text-stone-900 cursor-pointer"
                  >
                    {copiedMsgId === msg.id ? (
                      <>
                        <Check className="w-3 h-3 text-green-700" />
                        <span className="text-green-800">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                  {speechSynthSupported && (
                    <button
                      type="button"
                      onClick={() => {
                        const spoken = formatForSpeech(msg.content);
                        if (!spoken) return;
                        window.speechSynthesis.cancel();
                        const utter = new SpeechSynthesisUtterance(spoken);
                        utter.lang = voiceLangRef.current;
                        utter.rate = 1.02;
                        const chosen = pickVoice(voiceLangRef.current);
                        if (chosen) utter.voice = chosen;
                        utter.onstart = () => setVoiceState('speaking');
                        utter.onend = () => setVoiceState('idle');
                        utter.onerror = () => setVoiceState('idle');
                        setVoiceState('speaking');
                        window.speechSynthesis.speak(utter);
                      }}
                      className="inline-flex items-center gap-1 hover:text-stone-900 cursor-pointer"
                    >
                      <Volume2 className="w-3 h-3" />
                      <span>Listen</span>
                    </button>
                  )}
                </div>
              </div>

              {msg.preview && (
                <div className="w-full min-w-0 p-3.5 sm:p-4 rounded-xl bg-white border border-stone-200 space-y-2.5">
                  <div className="flex flex-wrap items-baseline sm:items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-stone-900 min-w-0 break-words">
                      Preview · {msg.preview.cart.restaurant_name}
                    </p>
                    <span className="font-mono text-sm font-semibold text-stone-900 tabular-nums shrink-0">
                      ₹{msg.preview.cart.total}
                    </span>
                  </div>
                  <p className="text-xs text-stone-600 font-mono tabular-nums break-all sm:break-normal">
                    ID {msg.preview.confirmation_id} · ETA {msg.preview.cart.eta_minutes ?? 25} min
                  </p>
                  {msg.preview.requires_high_value_confirmation && (
                    <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-2">
                      Total exceeds ₹2,000. Explicitly reply “Yes, confirm this high-value order” or use the Live Cart confirmation box.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        sendMessage(
                          msg.preview?.requires_high_value_confirmation
                            ? `Yes, I explicitly confirm placing the high-value order ${msg.preview.confirmation_id} above ₹2,000.`
                            : `Yes, please place order ${msg.preview?.confirmation_id}.`
                        )
                      }
                      disabled={sending}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {msg.preview.requires_high_value_confirmation ? 'Confirm Above ₹2,000' : 'Yes, Place Order'}
                    </button>
                    <button
                      type="button"
                      onClick={() => sendMessage('Cancel this preview and show other options')}
                      disabled={sending}
                      className="px-3 py-1.5 text-xs font-medium text-stone-600 hover:text-stone-900 border border-stone-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Change Order
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div className="flex flex-col items-start gap-2.5 max-w-[96%] sm:max-w-[90%] min-w-0">
            {(liveTraces.length > 0 || activeToolName) && (
              <div className="w-full min-w-0 rounded-lg border border-stone-200 bg-stone-50/60 overflow-hidden">
                <div className="px-3 py-1.5 border-b border-stone-200 text-xs text-stone-500 flex items-center justify-between gap-2">
                  <span className="truncate">
                    {activeToolName
                      ? `Calling ${activeToolName}...`
                      : `Completed ${liveTraces.length} tool call(s)`}
                  </span>
                </div>
                {liveTraces.map((t) => (
                  <ToolTraceRow key={t.id} trace={t} />
                ))}
              </div>
            )}
            {streamingText ? (
              <div className="max-w-full min-w-0 overflow-hidden bg-stone-50 border border-stone-200 rounded-xl rounded-bl-sm px-3.5 sm:px-4 py-3 break-words">
                <RichReply text={streamingText} />
              </div>
            ) : (
              <div className="text-xs text-stone-500 px-1">
                {activeToolName ? `Running ${activeToolName}...` : 'Genie is checking safe options...'}
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Contextual follow-up chips */}
      {messages.length > 0 && !sending && (
        <div className="px-3.5 sm:px-4 py-2 border-t border-stone-100 bg-white flex items-center gap-2 overflow-x-auto no-scrollbar">
          {(hasPreview
            ? [
                { label: 'Yes, place order', prompt: 'Yes, go ahead and place my previewed order.' },
                { label: 'Make it less spicy', prompt: 'Swap the dish in my cart for something less spicy' },
                { label: 'Show another spot', prompt: 'Suggest a different restaurant under my budget' },
                { label: 'Track latest order', prompt: 'Track my latest order status' },
              ]
            : hasCartItems
            ? [
                { label: 'Make it two', prompt: 'Make it two of the last item I added' },
                { label: 'Less spicy option', prompt: 'Swap it for something less spicy' },
                { label: 'Preview my order', prompt: 'Show me the cart preview before ordering' },
                { label: 'View cart', prompt: 'Show me what is currently in my cart' },
              ]
            : [
                { label: 'Something spicy', prompt: 'Find me something spicy under my budget arriving fast' },
                { label: 'Jain-friendly pick', prompt: 'Suggest a highly rated Jain-friendly dish near me' },
                { label: 'Weather pick', prompt: 'What should I order for this weather and time of day?' },
                { label: 'Track latest order', prompt: 'Track my latest order' },
              ]
          ).map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => void sendMessage(chip.prompt)}
              className="px-2.5 py-1 text-xs text-stone-700 bg-stone-50 hover:bg-orange-50 hover:text-orange-900 border border-stone-200 hover:border-orange-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Live Voice Status & Interim Transcript Strip */}
      {(voiceStatusLabel || interimTranscript || voiceNotice) && (
        <div className="px-4 py-2 border-t border-stone-200 bg-orange-50/50 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            {voiceState === 'listening' && (
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full bg-orange-700 animate-pulse shrink-0"
              />
            )}
            {voiceStatusLabel && (
              <span className="font-medium text-orange-900 shrink-0">{voiceStatusLabel}</span>
            )}
            {interimTranscript ? (
              <span className="text-stone-700 italic truncate">“{interimTranscript}”</span>
            ) : voiceNotice ? (
              <span className="text-stone-600 truncate">{voiceNotice}</span>
            ) : handsFreeMode ? (
              <span className="text-stone-600 truncate">
                Try: “Order something spicy under ₹300” · “Make it two” · “Stop listening”
              </span>
            ) : null}
          </div>
          {handsFreeMode && (
            <button
              type="button"
              onClick={toggleHandsFree}
              className="text-xs font-medium text-stone-700 hover:text-stone-900 underline cursor-pointer shrink-0 whitespace-nowrap"
            >
              Pause voice
            </button>
          )}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="px-3 sm:px-4 py-2.5 sm:py-3 border-t border-stone-200 bg-stone-50/70 flex items-center gap-2"
      >
        {speechRecSupported && (
          <button
            type="button"
            onClick={toggleSingleShotMic}
            disabled={sending}
            aria-label={voiceState === 'listening' ? 'Stop voice input' : 'Start voice input'}
            title={voiceState === 'listening' ? 'Stop listening' : 'Dictate order'}
            className={`p-2.5 rounded-lg border transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
              voiceState === 'listening'
                ? 'bg-orange-700 text-white border-orange-700'
                : 'bg-white text-stone-600 border-stone-300 hover:text-stone-900'
            }`}
          >
            {voiceState === 'listening' ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            handsFreeMode
              ? 'Speak hands-free or type...'
              : 'Ask Genie: "spicy veg under ₹300"'
          }
          className="flex-1 min-w-0 px-3 sm:px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="px-3 sm:px-4 py-2.5 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <span className="hidden sm:inline">Send</span>
          <Send className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
        </button>
      </form>
    </div>
  );
}
