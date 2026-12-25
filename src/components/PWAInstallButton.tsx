import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {isInstallable && (
          <button
            type="button"
            onClick={install}
            className={`inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap ${
              compact ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
            }`}
          >
            <Download className="h-3.5 w-3.5" />
            <span>ຕິດຕັ້ງແອັບ Mini Hot Pot Shop</span>
          </button>
        )}

        {!isInstallable && (
          <button
            type="button"
            onClick={() => setShowGuideModal(true)}
            className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap ${
              compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5 text-slate-600" />
            <span>{isIOS ? 'ຕິດຕັ້ງໃສ່ iPhone / iPad' : 'ຕິດຕັ້ງເປັນແອັບໜ້າຈໍ (PWA)'}</span>
          </button>
        )}
      </div>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 text-slate-900 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold">ຕິດຕັ້ງ Mini Hot Pot Shop</h3>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-2 text-sm text-slate-700">
                <p>ສຳລັບ iPhone / iPad (Safari):</p>
                <ol className="list-decimal space-y-1.5 pl-5 text-xs text-slate-600">
                  <li>ກົດປຸ່ມ Share (ຮູບສີ່ຫຼ່ຽມມີລູກສອນຊີ້ຂຶ້ນ) ໃນ Safari.</li>
                  <li>ເລື່ອນລົງແລ້ວເລືອກ <strong>Add to Home Screen</strong>.</li>
                  <li>ກົດ <strong>Add</strong> — ຈະໄດ້ໄອຄ້ອນ Mini Hot Pot Shop ເປີດເຕັມຈໍຄືແອັບ.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-xs leading-relaxed text-slate-600">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="font-bold text-slate-900">ຜ່ານ Chrome / Microsoft Edge / Android Tablet</div>
                  <p className="mt-1">
                    ກົດປຸ່ມ <strong>Install Mini Hot Pot Shop</strong> ໃນແຖບ URL ດ້ານເທິງຂວາຂອງບລາວເຊີ (ຫຼື ເມນູ ⋮ &gt; Apps &gt; Install this site as an app).
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="font-bold text-slate-900">ຕິດຕັ້ງໃນຄອມພິວເຕີ Windows (ຫຼັງ Export ໂຄດ)</div>
                  <p className="mt-1">
                    ເປີດໂຟນເດີ <code className="font-mono font-semibold">windows\Install-Mini-Hot-Pot-Shop.bat</code> ໃນໂຄດທີ່ Export ອອກມາ ແລ້ວປ້ອນລະຫັດຜູ້ສ້າງເພື່ອອະນຸມັດຕິດຕັ້ງລົງ Windows Desktop, ປຸ່ມ Windows ແລະ Taskbar.
                  </p>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                ປິດ
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
