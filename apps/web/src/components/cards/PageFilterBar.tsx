import { COMPARE_GROUP_COLORS, humanizeIdent } from '../../lib/compare';
import { usePageFilter } from '../../lib/pageFilter';
import { CheckChip } from '../ui/CheckChip';
import { CloseIcon } from '../ui/icons';

/**
 * Veri sayfalarının filtre çubuğu: yıl kutucukları (tek yıl da seçilebilir —
 * burası karşılaştırma değil) ve grafiklerden gelen kırılım seçimleri.
 * Filtrelenecek bir şey yoksa hiç görünmez.
 */
export function PageFilterBar() {
  const filter = usePageFilter();
  if (!filter) return null;

  const { allYears, activeYears, toggleYear, toggleAllYears, selections } = filter;
  if (allYears.length === 0 && selections.length === 0) return null;

  return (
    <div className="mb-4 rounded-xl border border-border bg-surface px-3.5 py-3">
      {allYears.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-xs font-semibold">Yıl</span>
          <label className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-text-muted">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 cursor-pointer accent-primary"
              checked={activeYears.length === allYears.length}
              onChange={toggleAllYears}
            />
            Tümü
          </label>
          <div className="flex flex-wrap gap-2">
            {allYears.map((year, i) => (
              <CheckChip
                key={year}
                label={year}
                color={COMPARE_GROUP_COLORS[i % COMPARE_GROUP_COLORS.length]}
                checked={activeYears.includes(year)}
                onToggle={() => toggleYear(year)}
              />
            ))}
          </div>
          <span className="ml-auto text-[10px] text-text-muted">
            {activeYears.length}/{allYears.length} yıl seçili
          </span>
        </div>
      ) : null}

      {selections.length > 0 ? (
        <div
          className={`flex flex-wrap items-center gap-2 ${
            allYears.length > 0 ? 'mt-3 border-t border-border pt-3' : ''
          }`}
        >
          <span className="text-xs font-semibold">Grafik filtreleri</span>
          <span className="text-[10px] text-text-muted">(herhangi biri — VEYA)</span>
          {selections.map((s) => (
            <button
              key={`${s.table}:${s.column}:${s.value}`}
              type="button"
              className="flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-medium text-primary transition hover:bg-primary/20"
              onClick={() => filter.removeSelection(s)}
              title={`${humanizeIdent(s.column)} = ${s.value} filtresini kaldır`}
            >
              <span className="text-text-muted">{humanizeIdent(s.column)}:</span>
              {s.value}
              <CloseIcon size={10} />
            </button>
          ))}
          <button
            type="button"
            className="ml-auto text-[10px] text-text-muted underline-offset-2 transition hover:text-danger hover:underline"
            onClick={filter.clearSelections}
          >
            Filtreleri temizle
          </button>
        </div>
      ) : null}
    </div>
  );
}
