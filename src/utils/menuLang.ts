import type { MenuDisplayLang, MenuItem, OrderItem } from '../types/pos';

export const MENU_DISPLAY_LANG_OPTIONS: Array<{
  code: MenuDisplayLang;
  short: string;
  label: string;
}> = [
  { code: 'lo', short: 'LA', label: 'ລາວ' },
  { code: 'th', short: 'TH', label: 'ໄທ' },
  { code: 'en', short: 'EN', label: 'ອັງກິດ' },
  { code: 'zh', short: 'ZH', label: 'ຈີນ' },
  { code: 'ja', short: 'JA', label: 'ຍີ່ປຸ່ນ' },
  { code: 'fr', short: 'FR', label: 'ຝຣັ່ງ' },
];

export function getMenuDisplayLangLabel(lang?: MenuDisplayLang): string {
  return MENU_DISPLAY_LANG_OPTIONS.find((o) => o.code === lang)?.label || 'ລາວ';
}

export function getLocalizedMenuName(
  item: Pick<MenuItem, 'name' | 'translations'>,
  lang?: MenuDisplayLang
): string {
  const safeLang = lang || 'lo';
  if (safeLang === 'lo') return item.name;
  const translated = item.translations?.[safeLang];
  return translated && translated.trim() ? translated.trim() : item.name;
}

export function getLocalizedOrderItemName(
  orderItem: Pick<OrderItem, 'menuItemId' | 'name' | 'translations'>,
  menu: MenuItem[],
  lang?: MenuDisplayLang
): string {
  const safeLang = lang || 'lo';
  if (safeLang === 'lo') return orderItem.name;
  if (orderItem.translations?.[safeLang]?.trim()) {
    return orderItem.translations[safeLang]!.trim();
  }
  const matched =
    menu.find((m) => m.id === orderItem.menuItemId) ||
    menu.find((m) => m.name.trim().toLowerCase() === orderItem.name.trim().toLowerCase());
  if (matched?.translations?.[safeLang]?.trim()) {
    return matched.translations[safeLang]!.trim();
  }
  return orderItem.name;
}
