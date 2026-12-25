import React from 'react';
import { AlertCircle, Cloud, Loader2, ShieldCheck, WifiOff } from 'lucide-react';

interface CloudLoginGateProps {
  shopName: string;
  logoSrc: string;
  projectId: string;
  databaseId: string;
  authReady: boolean;
  signingIn: boolean;
  error: string | null;
  onSignInGoogle: () => void;
  onContinueOffline: () => void;
}

const GoogleMark: React.FC = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
    />
  </svg>
);

export const CloudLoginGate: React.FC<CloudLoginGateProps> = ({
  shopName,
  logoSrc,
  projectId,
  databaseId,
  authReady,
  signingIn,
  error,
  onSignInGoogle,
  onContinueOffline,
}) => {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#D4330C] via-[#E84D14] to-[#F4721E] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-white/25 bg-white p-7 text-slate-900 shadow-2xl sm:p-8">
        <div className="flex flex-col items-center text-center">
          <img
            src={logoSrc}
            alt={shopName}
            referrerPolicy="no-referrer"
            className="h-20 w-20 rounded-2xl border border-slate-200 bg-white object-cover shadow-sm"
          />
          <h1 className="mt-4 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            {shopName}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            ເຂົ້າສູ່ລະບົບດ້ວຍບັນຊີ Google ເພື່ອເຊື່ອມຕໍ່ຖານຂໍ້ມູນ ແລະ ເຂົ້າສູ່ໜ້າຫຼັກ
          </p>
        </div>

        <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950">
          <div className="flex items-center gap-2 font-semibold">
            <Cloud className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>ໂປຣເຈັກຖານຂໍ້ມູນ: {projectId}</span>
          </div>
          <p className="mt-1 text-[11px] text-emerald-800/90">
            ບັນທຶກບິນຂາຍ, ເງິນສົດ, ເງິນໂອນ, ບິນຕິດໜີ້ ແລະ ເມນູອັດຕະໂນມັດລົງ Firestore
          </p>
        </div>

        {!authReady ? (
          <div className="mt-6 flex flex-col items-center gap-2.5 py-4 text-sm text-slate-600">
            <Loader2 className="h-6 w-6 animate-spin text-[#E84D14]" />
            <span>ກຳລັງກວດສອບການເຂົ້າສູ່ລະບົບ...</span>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span className="break-words">{error}</span>
              </div>
            )}

            <button
              type="button"
              onClick={onSignInGoogle}
              disabled={signingIn}
              className="flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-900 shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {signingIn ? (
                <Loader2 className="h-5 w-5 animate-spin text-[#E84D14]" />
              ) : (
                <GoogleMark />
              )}
              <span>
                {signingIn ? 'ກຳລັງເຂົ້າສູ່ລະບົບ...' : 'ເຂົ້າສູ່ລະບົບດ້ວຍ Google'}
              </span>
            </button>

            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>
                ກະລຸນາເລືອກບັນຊີ Gmail ຂອງຮ້ານທີ່ທ່ານໃຊ້ເປັນເຈົ້າຂອງຖານຂໍ້ມູນ (ສາມາດສະຫຼັບບັນຊີໄດ້ທຸກເວລາ).
              </span>
            </p>

            <div className="border-t border-slate-100 pt-4 text-center">
              <button
                type="button"
                onClick={onContinueOffline}
                disabled={signingIn}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 underline-offset-4 transition-colors hover:text-slate-800 hover:underline disabled:opacity-50"
              >
                <WifiOff className="h-3.5 w-3.5" />
                <span>ໃຊ້ງານຊົ່ວຄາວໂດຍຍັງບໍ່ລັອກອິນ (Offline)</span>
              </button>
            </div>
          </div>
        )}

        <p className="mt-5 truncate text-center font-mono text-[10px] text-slate-400">
          DB: {databaseId}
        </p>
      </div>
    </div>
  );
};
