import React, { useEffect, useState } from 'react';
import { ArrowLeft, Maximize2, Minimize2, UtensilsCrossed } from 'lucide-react';
import type { PosStatePayload } from '../types/pos';
import { formatLak } from '../utils/audio';
import { getLocalizedMenuName, getMenuDisplayLangLabel } from '../utils/menuLang';

interface MenuBoardDisplayProps {
  state: PosStatePayload;
  onSwitchScreen?: (mode: 'customer' | 'transfers' | 'menu') => void;
  onCloseStandalone?: () => void;
}

export const MenuBoardDisplay: React.FC<MenuBoardDisplayProps> = ({
  state,
  onCloseStandalone,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const menuLang = state.settings.menuDisplayLanguage || 'lo';

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen may be restricted inside sandboxed preview iframe
    }
  };

  const categoriesToShow =
    selectedCategory === 'all'
      ? state.categories
      : state.categories.filter((c) => c.id === selectedCategory);

  return (
    <div className="min-h-screen bg-[#F8F9FA] p-5 md:p-8 text-slate-900">
      <div className="mx-auto max-w-[1440px] space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              ລາຍການເມນູອາຫານ &amp; ເຄື່ອງດື່ມ{menuLang !== 'lo' ? ` · ພາສາເມນູ: ${getMenuDisplayLangLabel(menuLang)}` : ''}
            </div>
            <h1 className="mt-0.5 text-2xl font-bold text-slate-900">
              {state.settings.shopName} — ເມນູປະຈຳຮ້ານ
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="ຂະຫຍາຍເຕັມຈໍ (ຫຼື ກົດ F11)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              {isFullscreen ? 'ອອກຈາກເຕັມຈໍ' : 'ເຕັມຈໍ (F11)'}
            </button>
            {onCloseStandalone && (
              <button
                type="button"
                onClick={onCloseStandalone}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                ປິດຈໍນີ້
              </button>
            )}
          </div>
        </header>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-200/70 p-1.5 w-fit">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${
              selectedCategory === 'all'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            ທັງໝົດ ({state.menu.length})
          </button>
          {state.categories.map((cat) => {
            const count = state.menu.filter((m) => m.category === cat.id).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${
                  selectedCategory === cat.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat.label} ({count})
              </button>
            );
          })}
        </div>

        {/* Menu Sections */}
        <div className="space-y-8">
          {categoriesToShow.map((cat) => {
            const items = state.menu.filter((m) => m.category === cat.id);
            if (items.length === 0) return null;
            return (
              <section key={cat.id} className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h2 className="text-lg font-bold text-slate-900">{cat.label}</h2>
                  <span className="font-mono-nums text-xs text-slate-500">
                    {items.length} ລາຍການ
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {items.map((item) => {
                    const displayName = getLocalizedMenuName(item, menuLang);
                    return (
                      <div
                        key={item.id}
                        className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
                      >
                        <div className="aspect-[4/3] w-full overflow-hidden bg-slate-100">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={displayName}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-slate-300">
                              <UtensilsCrossed className="h-8 w-8" />
                            </div>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col justify-between p-3">
                          <div className="text-sm font-bold leading-snug text-slate-900">
                            {displayName}
                          </div>
                          <div className="mt-2 font-mono-nums text-base font-extrabold text-emerald-700">
                            {formatLak(item.price)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};
