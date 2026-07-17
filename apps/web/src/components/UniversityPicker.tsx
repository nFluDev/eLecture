import type { UniversityListItem } from '@akademiq/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';

/** Searchable university picker (202 universities, project.md §4). */
export function UniversityPicker({
  universities,
  value,
  onChange,
}: {
  universities: UniversityListItem[];
  value: string | undefined;
  onChange: (id: string | undefined) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = universities.find((u) => u.id === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    if (!q) return universities;
    return universities.filter((u) => u.name.toLocaleLowerCase('tr').includes(q));
  }, [universities, query]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  return (
    <div ref={rootRef} className="relative">
      <input
        type="text"
        className="field"
        placeholder="Üniversitenizi arayın (isteğe bağlı)"
        value={open ? query : (selected?.name ?? '')}
        onFocus={() => {
          setOpen(true);
          setQuery('');
        }}
        onChange={(e) => setQuery(e.target.value)}
      />
      {selected && !open ? (
        <button
          type="button"
          aria-label="Seçimi temizle"
          className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted transition hover:text-danger"
          onClick={() => onChange(undefined)}
        >
          ✕
        </button>
      ) : null}
      <AnimatePresence>
        {open ? (
          <motion.ul
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="absolute z-20 mt-1.5 max-h-64 w-full overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-xl"
          >
            {filtered.length === 0 ? (
              <li className="px-3.5 py-2.5 text-sm text-text-muted">Sonuç bulunamadı.</li>
            ) : (
              filtered.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    className={`w-full px-3.5 py-2 text-left text-sm transition hover:bg-surface-2 ${
                      u.id === value ? 'font-semibold text-primary' : 'text-text'
                    }`}
                    onClick={() => {
                      onChange(u.id);
                      setOpen(false);
                    }}
                  >
                    {u.name}
                  </button>
                </li>
              ))
            )}
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
