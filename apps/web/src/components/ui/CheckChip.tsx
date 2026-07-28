/**
 * Renkli seçim kutucuğu — karşılaştırma ve veri sayfalarındaki yıl/kategori
 * filtreleri bunu paylaşır (akademiq'in checkbox çipi deseni).
 */
export function CheckChip({
  label,
  color,
  checked,
  onToggle,
}: {
  label: string;
  color: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <label
      className="flex cursor-pointer select-none items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs font-medium transition"
      style={checked ? { background: `${color}18`, borderColor: `${color}55`, color } : undefined}
    >
      <input
        type="checkbox"
        className="h-3 w-3 cursor-pointer"
        style={{ accentColor: color }}
        checked={checked}
        onChange={onToggle}
      />
      <span className={checked ? '' : 'text-text-muted'}>{label}</span>
    </label>
  );
}
