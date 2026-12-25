import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Mic, RefreshCw, Speaker, Volume2 } from 'lucide-react';
import { playPaymentChime } from '../utils/audio';
import {
  AUTO_LAPTOP_SINK,
  type AudioOutputDeviceOption,
  type AudioRoutingSettings,
  hasRealAudioLabels,
  isSetSinkIdSupported,
  listAudioOutputDevices,
  loadAudioRoutingSettings,
  resolveEffectiveSinkId,
  saveAudioRoutingSettings,
  subscribeAudioRoutingSettings,
  unlockAudioOutputLabels,
} from '../utils/audioSettings';

interface AudioRoutingPanelProps {
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const AudioRoutingPanel: React.FC<AudioRoutingPanelProps> = ({ onNotify }) => {
  const [cfg, setCfg] = useState<AudioRoutingSettings>(() => loadAudioRoutingSettings());
  const [outputs, setOutputs] = useState<AudioOutputDeviceOption[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [unlockingLabels, setUnlockingLabels] = useState(false);
  const [resolvedAssistantLabel, setResolvedAssistantLabel] = useState<string>('');
  const [lastTestInfo, setLastTestInfo] = useState<Record<string, { ok: boolean; text: string }>>({});
  const sinkSupported = isSetSinkIdSupported();
  const labelsUnlocked = hasRealAudioLabels(outputs);

  const refreshDevices = useCallback(
    async (showToast = false) => {
      setLoadingDevices(true);
      try {
        const list = await listAudioOutputDevices();
        setOutputs(list);
        if (showToast) {
          onNotify(
            list.length > 0
              ? `ພົບອຸປະກອນສຽງອອກ ${list.length} ລາຍການ`
              : 'ບໍ່ພົບອຸປະກອນສຽງອອກເພີ່ມເຕີມ (ໃຊ້ຄ່າເລີ່ມຕົ້ນຂອງລະບົບ)',
            'info'
          );
        }
      } finally {
        setLoadingDevices(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void refreshDevices(false);
    const unsub = subscribeAudioRoutingSettings((next) => setCfg(next));
    const onDeviceChange = () => void refreshDevices(false);
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);
    }
    return () => {
      unsub();
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
        navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange);
      }
    };
  }, [refreshDevices]);

  useEffect(() => {
    let active = true;
    void resolveEffectiveSinkId(cfg.assistantOutputDeviceId, cfg.assistantOutputDeviceLabel).then(
      (res) => {
        if (active) setResolvedAssistantLabel(res.matchedLabel);
      }
    );
    return () => {
      active = false;
    };
  }, [cfg.assistantOutputDeviceId, cfg.assistantOutputDeviceLabel, outputs]);

  const handleUnlockLabels = async () => {
    setUnlockingLabels(true);
    try {
      const res = await unlockAudioOutputLabels();
      setOutputs(res.devices);
      if (res.unlocked) {
        onNotify(`ດຶງຊື່ລຳໂພງສຳເລັດ (${res.devices.length} ລາຍການ) — ເລືອກລຳໂພງໂນດບຸກໄດ້ເລີຍ`, 'success');
      } else {
        onNotify(
          res.error || 'ຍັງບໍ່ສາມາດອ່ານຊື່ລຳໂພງໄດ້ — ກະລຸນາອະນຸຍາດສິດໄມໂຄຣໂຟນໃນ Browser/Windows',
          'error'
        );
      }
    } finally {
      setUnlockingLabels(false);
    }
  };

  const updateCfg = (patch: Partial<AudioRoutingSettings>) => {
    const next = saveAudioRoutingSettings(patch);
    setCfg(next);
  };

  const findLabel = (id: string) => {
    if (!id || id === AUTO_LAPTOP_SINK) return '';
    return outputs.find((d) => d.deviceId === id)?.rawLabel || '';
  };

  const handleTest = async (
    key: 'assistant' | 'customer' | 'transfer',
    sinkId: string,
    savedLabel: string,
    title: string
  ) => {
    const result = await playPaymentChime(sinkId, savedLabel);
    if (result.ok) {
      const via =
        result.method === 'audio-context'
          ? 'ລັອກລຳໂພງໂດຍຕົງ'
          : result.method === 'media-bridge'
            ? 'ລັອກລຳໂພງຜ່ານ audio bridge'
            : 'ຄ່າເລີ່ມຕົ້ນຂອງ Windows';
      const text = `ສຽງອອກທາງ: ${result.label || 'Default'} (${via})`;
      setLastTestInfo((prev) => ({ ...prev, [key]: { ok: true, text } }));
      onNotify(`ທົດສອບ ${title}: ${text}`, 'success');
    } else {
      const text = `ສົ່ງສຽງແຍກບໍ່ສຳເລັດ (${result.error || 'driver ບໍ່ຮອງຮັບ'}) — ລອງຕັ້ງໃນ Windows Sound Settings`;
      setLastTestInfo((prev) => ({ ...prev, [key]: { ok: false, text } }));
      onNotify(text, 'error');
    }
  };

  const renderSelect = (
    key: 'assistant' | 'customer' | 'transfer',
    value: string,
    savedLabel: string,
    onChange: (nextVal: string, nextLabel: string) => void,
    testLabel: string,
    allowAutoLaptop = false
  ) => {
    const testResult = lastTestInfo[key];
    return (
      <div className="mt-2 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={value}
            onChange={(e) => {
              const nextVal = e.target.value;
              const nextLabel = findLabel(nextVal);
              onChange(nextVal, nextLabel);
              setLastTestInfo((prev) => {
                const copy = { ...prev };
                delete copy[key];
                return copy;
              });
            }}
            disabled={!sinkSupported}
            className="min-w-[180px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
          >
            {allowAutoLaptop && (
              <option value={AUTO_LAPTOP_SINK}>
                ອັດຕະໂນມັດ: ລຳໂພງໂນດບຸກ (ຫຼີກລ່ຽງ HDMI)
              </option>
            )}
            <option value="">ຄ່າເລີ່ມຕົ້ນຂອງ Windows / Browser</option>
            {outputs.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
                {d.isExternalDisplay ? ' (ຈໍນອກ/HDMI)' : d.isLaptopSpeaker ? ' (ໂນດບຸກ)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleTest(key, value, savedLabel, testLabel)}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 shrink-0"
          >
            <Volume2 className="h-3.5 w-3.5" />
            ທົດສອບ
          </button>
        </div>
        {testResult && (
          <div
            className={`rounded-md px-2 py-1 text-[11px] font-medium ${
              testResult.ok
                ? 'bg-emerald-100/70 text-emerald-900'
                : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            {testResult.text}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 lg:col-span-12">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Speaker className="h-4 w-4 text-emerald-600" />
            <span>ຄວບຄຸມລຳໂພງ &amp; ສຽງແຍກແຕ່ລະຈໍ (ເມື່ອຕໍ່ HDMI / USB)</span>
          </h3>
          <p className="mt-1 text-xs text-slate-500 leading-relaxed">
            ເມື່ອສຽບສາຍ HDMI/USB Windows ມັກປ່ຽນລຳໂພງຫຼັກໄປຈໍນອກ — ເລືອກໂໝດ <strong>ອັດຕະໂນມັດ: ລຳໂພງໂນດບຸກ</strong> ຫຼື ລະບຸລຳໂພງໂນດບຸກເອງ ເພື່ອໃຫ້ສຽງຜູ້ຊ່ວຍດັງຢູ່ເຄື່ອງຫຼັກຕະຫຼອດ. ການປ່ຽນແປງບັນທຶກອັດຕະໂນມັດທັນທີ.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!labelsUnlocked && (
            <button
              type="button"
              disabled={unlockingLabels}
              onClick={() => void handleUnlockLabels()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
            >
              <Mic className="h-3.5 w-3.5" />
              {unlockingLabels ? 'ກຳລັງດຶງຊື່...' : 'ດຶງຊື່ລຳໂພງເຕັມ'}
            </button>
          )}
          <button
            type="button"
            disabled={loadingDevices}
            onClick={() => void refreshDevices(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingDevices ? 'animate-spin' : ''}`} />
            ຄົ້ນຫາລຳໂພງໃໝ່
          </button>
          {typeof window !== 'undefined' && window.desktopAPI?.openSoundSettings && (
            <button
              type="button"
              onClick={() => void window.desktopAPI?.openSoundSettings?.()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Windows Sound
            </button>
          )}
        </div>
      </div>

      {!sinkSupported && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Browser ນີ້ບໍ່ຮອງຮັບການເລືອກລຳໂພງແຍກພາຍໃນແອັບ — ກະລຸນາໃຊ້ແອັບ Windows (Electron / Chrome / Edge) ຫຼື ເລືອກລຳໂພງໃນ Windows Sound Settings.
        </div>
      )}

      {!labelsUnlocked && sinkSupported && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
          ຕອນນີ້ Browser ຍັງເຊື່ອງຊື່ລຳໂພງ (ເຫັນເປັນ “ລຳໂພງ #1 / #2”) — ກົດປຸ່ມ <strong>ດຶງຊື່ລຳໂພງເຕັມ</strong> ຂ້າງເທິງເພື່ອໃຫ້ແອັບແຍກ “Speakers (Realtek)” ອອກຈາກ “HDMI Monitor” ໄດ້ອັດຕະໂນມັດ.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Main Laptop / Assistant */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
          <div className="text-xs font-bold text-emerald-900">
            ໂນດບຸກຫຼັກ (ຜູ້ຊ່ວຍ “ເຄົາເຕີ້”)
          </div>
          <p className="text-[11px] text-emerald-800/80">
            ແນະນຳໃຫ້ໃຊ້ “ອັດຕະໂນມັດ: ລຳໂພງໂນດບຸກ” ຫຼື ເລືອກ Speakers (Realtek) ໂດຍຕົງ ເພື່ອບໍ່ໃຫ້ສຽງຫາຍຕອນສຽບ HDMI.
          </p>
          {renderSelect(
            'assistant',
            cfg.assistantOutputDeviceId,
            cfg.assistantOutputDeviceLabel,
            (val, label) =>
              updateCfg({ assistantOutputDeviceId: val, assistantOutputDeviceLabel: label }),
            'ລຳໂພງໂນດບຸກຫຼັກ',
            true
          )}
          {resolvedAssistantLabel && (
            <div className="text-[11px] text-emerald-800">
              ລຳໂພງທີ່ໃຊ້ຕອນນີ້: <span className="font-semibold">{resolvedAssistantLabel}</span>
            </div>
          )}
          <label className="mt-2 flex items-center gap-2 text-xs font-medium text-slate-700 pt-1">
            <input
              type="checkbox"
              checked={cfg.laptopTransferVoiceEnabled}
              onChange={(e) => updateCfg({ laptopTransferVoiceEnabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
            <span>ປະກາດສຽງເງິນໂອນເຂົ້າໃນໂນດບຸກ</span>
          </label>
        </div>

        {/* Screen 1: Customer Bill */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
          <label className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900">
            <span>ຈໍທີ 1: ຈໍບິນລູກຄ້າ</span>
            <input
              type="checkbox"
              checked={cfg.customerScreenAudioEnabled}
              onChange={(e) => updateCfg({ customerScreenAudioEnabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
          </label>
          <p className="text-[11px] text-slate-500">
            ເມື່ອເປີດ: ອ່ານຍອດບິນຂອງໂຕະທີ່ກຳລັງສະແດງອອກທາງລຳໂພງຈໍບິນ.
          </p>
          {renderSelect(
            'customer',
            cfg.customerScreenOutputDeviceId,
            cfg.customerScreenOutputDeviceLabel,
            (val, label) =>
              updateCfg({ customerScreenOutputDeviceId: val, customerScreenOutputDeviceLabel: label }),
            'ຈໍບິນລູກຄ້າ'
          )}
        </div>

        {/* Screen 2: Transfer Monitor */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
          <label className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900">
            <span>ຈໍທີ 2: ຈໍເງິນໂອນເຂົ້າ</span>
            <input
              type="checkbox"
              checked={cfg.transferScreenAudioEnabled}
              onChange={(e) => updateCfg({ transferScreenAudioEnabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
          </label>
          <p className="text-[11px] text-slate-500">
            ເມື່ອເປີດ: ລາຍງານ “ມີເງິນໂອນເຂົ້າແລ້ວເດີ ຈາກ... ເປັນຈຳນວນເງິນ... ກີບ”.
          </p>
          {renderSelect(
            'transfer',
            cfg.transferScreenOutputDeviceId,
            cfg.transferScreenOutputDeviceLabel,
            (val, label) =>
              updateCfg({ transferScreenOutputDeviceId: val, transferScreenOutputDeviceLabel: label }),
            'ຈໍເງິນໂອນເຂົ້າ'
          )}
        </div>
      </div>

      <p className="text-[11px] text-slate-500 leading-relaxed">
        <strong>ສຳຄັນສຳລັບ Windows ເມື່ອຕໍ່ HDMI:</strong> ຫາກສຽງຍັງເຂົ້າຈໍນອກຢູ່ ໃຫ້ກົດປຸ່ມ <strong>Windows Sound</strong> ຫຼື ໄອຄ້ອນລຳໂພງມຸມຂວາລຸ່ມ Windows ແລ້ວປ່ຽນ Output ຫຼັກກັບເປັນລຳໂພງໂນດບຸກ (Speakers / Realtek). ຫຼັງຈາກນັ້ນ ແອັບຈະສົ່ງສຽງຜູ້ຊ່ວຍອອກທາງໂນດບຸກຕະຫຼອດ.
      </p>
    </div>
  );
};
