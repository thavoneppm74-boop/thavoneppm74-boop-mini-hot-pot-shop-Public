import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Plus, RefreshCw, Trash2, Volume2 } from 'lucide-react';
import { playStreamingTts } from '../utils/audio';
import type { ReplyLanguageCode } from '../types/pos';

interface VoiceMemoryAudioEntry {
  hash: string;
  text: string;
  lang: ReplyLanguageCode;
  voice: string;
  provider: 'azure' | 'gemini';
  hits: number;
  sizeBytes: number;
  lastUsedAt: string;
}

interface VoiceMemoryCommandEntry {
  id: string;
  trigger: string;
  replyLao: string;
  source: 'owner' | 'learned';
  hits: number;
  lastUsedAt: string;
}

interface VoiceMemorySummary {
  audioCount: number;
  totalAudioHits: number;
  commandCount: number;
  totalCommandHits: number;
  providers: {
    memoryReady: boolean;
    azureConfigured: boolean;
    azureCooldownActive: boolean;
    geminiConfigured: boolean;
    geminiCooldownActive: boolean;
    browserFallbackReady: boolean;
  };
  audioEntries: VoiceMemoryAudioEntry[];
  commandEntries: VoiceMemoryCommandEntry[];
}

interface VoiceMemoryPanelProps {
  assistantName: string;
  replyLang: ReplyLanguageCode;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const VoiceMemoryPanel: React.FC<VoiceMemoryPanelProps> = ({
  assistantName,
  replyLang,
  onNotify,
}) => {
  const [data, setData] = useState<VoiceMemorySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [prewarming, setPrewarming] = useState(false);
  const [trigger, setTrigger] = useState('');
  const [replyLao, setReplyLao] = useState('');
  const [activeList, setActiveList] = useState<'commands' | 'audio'>('commands');
  const [playingKey, setPlayingKey] = useState<string | null>(null);

  const loadMemory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/voice/memory');
      if (res.ok) {
        setData((await res.json()) as VoiceMemorySummary);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMemory();
    const handleRestored = () => {
      void loadMemory();
    };
    window.addEventListener('mhp:voice-memory-restored', handleRestored);
    return () => window.removeEventListener('mhp:voice-memory-restored', handleRestored);
  }, [loadMemory]);

  const handleTeachPhrase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trigger.trim() || !replyLao.trim() || saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/voice/memory/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trigger: trigger.trim(), replyLao: replyLao.trim() }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || 'ບັນທຶກຄຳສອນບໍ່ສຳເລັດ', 'error');
        return;
      }
      setTrigger('');
      setReplyLao('');
      onNotify(`ສອນຄຳຕອບໃຫ້ "${assistantName || 'ເຄົາເຕີ້'}" ແລ້ວ`, 'success');
      window.dispatchEvent(new Event('mhp:voice-memory-changed'));
      await loadMemory();
    } catch {
      onNotify('ເຊື່ອມຕໍ່ບັນທຶກຄຳສອນຂັດຂ້ອງ', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCommand = async (id: string) => {
    const res = await fetch(`/api/voice/memory/command/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      window.dispatchEvent(new Event('mhp:voice-memory-changed'));
      await loadMemory();
    }
  };

  const handleDeleteAudio = async (hash: string) => {
    const res = await fetch(`/api/voice/memory/audio/${encodeURIComponent(hash)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      await loadMemory();
    }
  };

  const handlePrewarm = async () => {
    if (prewarming) return;
    setPrewarming(true);
    try {
      const res = await fetch('/api/voice/memory/prewarm', { method: 'POST' });
      const json = (await res.json()) as { message?: string; ok?: boolean };
      onNotify(json.message || 'ກວດສອບຄວາມຈຳສຽງສຳເລັດ', json.ok ? 'success' : 'info');
      await loadMemory();
    } catch {
      onNotify('ບໍ່ສາມາດບັນທຶກສຽງປະຈຳຮ້ານໄດ້ໃນຕອນນີ້', 'error');
    } finally {
      setPrewarming(false);
    }
  };

  const handleClearLearned = async (scope: 'audio' | 'commands') => {
    const res = await fetch('/api/voice/memory/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, includeOwner: false }),
    });
    if (res.ok) {
      onNotify(
        scope === 'audio' ? 'ລ້າງໄຟລ໌ສຽງທີ່ຈື່ໄວ້ແລ້ວ' : 'ລ້າງຄຳຕອບທີ່ຮຽນຮູ້ອັດຕະໂນມັດແລ້ວ',
        'info'
      );
      if (scope === 'commands') {
        window.dispatchEvent(new Event('mhp:voice-memory-changed'));
      }
      await loadMemory();
    }
  };

  const handlePlay = async (key: string, text: string, lang: ReplyLanguageCode) => {
    setPlayingKey(key);
    try {
      await playStreamingTts(text, lang);
    } finally {
      setPlayingKey(null);
      loadMemory();
    }
  };

  return (
    <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <BookOpen className="h-4 w-4 text-emerald-600" />
            ຄວາມຈຳສຽງ &amp; ຄຳສອນປະຈຳຮ້ານ ({assistantName || 'ເຄົາເຕີ້'})
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            ຄຳເວົ້າ ແລະ ສຽງຕອບກັບທີ່ເຄີຍໃຊ້ແລ້ວຈະຖືກບັນທຶກໄວ້ໃນເຄື່ອງເພື່ອໃຊ້ຊ້ຳແບບ 0 ໂຄຕ້າ. ຖ້າເປັນຄຳໃໝ່ລະບົບຈະສົ່ງຕໍ່ອັດຕະໂນມັດ: ຄວາມຈຳໃນເຄື່ອງ → Azure Neural → Gemini → ສຽງ Browser.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={prewarming}
            onClick={handlePrewarm}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            <Volume2 className="h-3.5 w-3.5" />
            {prewarming ? 'ກຳລັງບັນທຶກສຽງ...' : 'ຈື່ຄຳເວົ້າປະຈຳວັນ'}
          </button>
          <button
            type="button"
            onClick={loadMemory}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            title="ໂຫຼດຂໍ້ມູນໃໝ່"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compact counters & provider fallback chain overview */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-xs text-slate-500">ສຽງທີ່ຈື່ໄວ້</div>
          <div className="mt-0.5 font-mono-nums text-lg font-bold text-slate-900">
            {data?.audioCount ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-xs text-slate-500">ໃຊ້ສຽງຊ້ຳ (ປະຢັດໂຄຕ້າ)</div>
          <div className="mt-0.5 font-mono-nums text-lg font-bold text-emerald-700">
            {data?.totalAudioHits ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-xs text-slate-500">ຄຳຕອບທີ່ຈື່ໄວ້</div>
          <div className="mt-0.5 font-mono-nums text-lg font-bold text-slate-900">
            {data?.commandCount ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-xs text-slate-500">ຕອບຄຳເກົ່າຊ້ຳ (0 ໂຄຕ້າ)</div>
          <div className="mt-0.5 font-mono-nums text-lg font-bold text-emerald-700">
            {data?.totalCommandHits ?? 0}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <span className="font-medium text-slate-700">ລຳດັບການຕອບສຽງອັດຕະໂນມັດ:</span>
        <span className="rounded-md bg-emerald-50 px-2 py-1 font-medium text-emerald-800">
          1. ຄວາມຈຳເຄື່ອງ
        </span>
        <span className="text-slate-400">→</span>
        <span
          className={`rounded-md px-2 py-1 font-medium ${
            data?.providers.azureConfigured && !data.providers.azureCooldownActive
              ? 'bg-emerald-50 text-emerald-800'
              : 'bg-slate-100 text-slate-500'
          }`}
        >
          2. Azure Neural (
          {data?.providers.azureConfigured
            ? data.providers.azureCooldownActive
              ? 'ພັກຊົ່ວຄາວ'
              : 'ພ້ອມໃຊ້'
            : 'ຍັງບໍ່ໄດ້ຕັ້ງ'}
          )
        </span>
        <span className="text-slate-400">→</span>
        <span
          className={`rounded-md px-2 py-1 font-medium ${
            data?.providers.geminiConfigured && !data.providers.geminiCooldownActive
              ? 'bg-emerald-50 text-emerald-800'
              : 'bg-slate-100 text-slate-500'
          }`}
        >
          3. Gemini TTS (
          {data?.providers.geminiConfigured
            ? data.providers.geminiCooldownActive
              ? 'ພັກຊົ່ວຄາວ'
              : 'ພ້ອມໃຊ້'
            : 'ຍັງບໍ່ໄດ້ຕັ້ງ'}
          )
        </span>
        <span className="text-slate-400">→</span>
        <span className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-700">
          4. ສຽງ Browser
        </span>
      </div>

      {/* Teach custom phrase form */}
      <form
        onSubmit={handleTeachPhrase}
        className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-12"
      >
        <input
          type="text"
          value={trigger}
          onChange={(e) => setTrigger(e.target.value)}
          placeholder="ຄຳຖາມ / ຄຳເວົ້າ (ເຊັ່ນ: ຮ້ານເປີດຈັກໂມງ)"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 sm:col-span-5"
        />
        <input
          type="text"
          value={replyLao}
          onChange={(e) => setReplyLao(e.target.value)}
          placeholder="ຄຳຕອບທີ່ໃຫ້ຜູ້ຊ່ວຍຈື່ (ເຊັ່ນ: ຮ້ານເປີດ 07:00 ຫາ 21:00 ເຈົ້າ)"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 sm:col-span-5"
        />
        <button
          type="submit"
          disabled={saving || !trigger.trim() || !replyLao.trim()}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 sm:col-span-2"
        >
          <Plus className="h-3.5 w-3.5" />
          ສອນຄຳຕອບ
        </button>
      </form>

      {/* Switch between remembered commands and saved audio clips */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setActiveList('commands')}
              className={`rounded-md px-3 py-1.5 ${
                activeList === 'commands' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              ຄຳຕອບທີ່ຈື່ ({data?.commandCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setActiveList('audio')}
              className={`rounded-md px-3 py-1.5 ${
                activeList === 'audio' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              ໄຟລ໌ສຽງທີ່ຈື່ ({data?.audioCount ?? 0})
            </button>
          </div>
          <button
            type="button"
            onClick={() => handleClearLearned(activeList)}
            className="text-xs font-medium text-slate-500 hover:text-red-600"
          >
            {activeList === 'audio' ? 'ລ້າງໄຟລ໌ສຽງທັງໝົດ' : 'ລ້າງຄຳທີ່ຮຽນຮູ້ອັດຕະໂນມັດ'}
          </button>
        </div>

        {activeList === 'commands' ? (
          <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {!data || data.commandEntries.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                ຍັງບໍ່ມີຄຳສອນ — ເວລາເວົ້າຄຳທັກທາຍເລື້ອຍໆ ລະບົບຈະຈື່ເອງອັດຕະໂນມັດ ຫຼື ພິມສອນດ້ານເທິງໄດ້ເລີຍ
              </div>
            ) : (
              data.commandEntries.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">“{item.trigger}”</span>
                      <span className="text-[11px] text-slate-500">
                        {item.source === 'owner' ? 'ເຈົ້າຂອງສອນ' : 'ຈື່ອັດຕະໂນມັດ'} · ໃຊ້ຊ້ຳ {item.hits} ຄັ້ງ
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-600">→ {item.replyLao}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handlePlay(item.id, item.replyLao, replyLang)}
                      className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-emerald-700"
                      title="ລອງຟັງສຽງ"
                    >
                      <Volume2
                        className={`h-3.5 w-3.5 ${playingKey === item.id ? 'text-emerald-600' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCommand(item.id)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      title="ລຶບ"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {!data || data.audioEntries.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                ຍັງບໍ່ມີໄຟລ໌ສຽງໃນຄວາມຈຳ — ເມື່ອລະບົບເວົ້າສຽງ AI ຄັ້ງທຳອິດ ມັນຈະຖືກບັນທຶກໄວ້ໃຊ້ຊ້ຳອັດຕະໂນມັດ
              </div>
            ) : (
              data.audioEntries.map((item) => (
                <div
                  key={item.hash}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-slate-900">{item.text}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {item.provider === 'azure' ? 'Azure Neural' : 'Gemini'} · ໃຊ້ຊ້ຳ {item.hits} ຄັ້ງ ·{' '}
                      {Math.max(1, Math.round(item.sizeBytes / 1024))} KB
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handlePlay(item.hash, item.text, item.lang)}
                      className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-emerald-700"
                      title="ຟັງສຽງ"
                    >
                      <Volume2
                        className={`h-3.5 w-3.5 ${playingKey === item.hash ? 'text-emerald-600' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAudio(item.hash)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      title="ລຶບ"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
