import { createContext, useContext } from 'react';

/**
 * Karşılaştırma sayfasının global filtresi (akademiq deseni): yıl seçimi
 * sayfanın üst çubuğundaki checkboxlardan yapılır ve TÜM karşılaştırma
 * kartlarına buradan iner. Context yoksa (ör. şablon önizlemesi) kartlar
 * kendi yerel seçimleriyle çalışmaya devam eder.
 */
export interface CompareFilter {
  selectedYears: string[];
}

export const CompareFilterContext = createContext<CompareFilter | null>(null);

export function useCompareFilter(): CompareFilter | null {
  return useContext(CompareFilterContext);
}

/** Kategori (tablo) renk paleti — akademiq'in kategori renkleriyle aynı ruh. */
export const COMPARE_GROUP_COLORS = [
  '#6366f1',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#22d3ee',
  '#8b5cf6',
  '#f43f5e',
  '#22c55e',
  '#3b82f6',
  '#eab308',
];

/** `ogrenci_topluluklari` → "Ogrenci Topluluklari" */
export function humanizeIdent(ident: string): string {
  return ident
    .replace(/^t_\d+_/, '')
    .split('_')
    .filter(Boolean)
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}
