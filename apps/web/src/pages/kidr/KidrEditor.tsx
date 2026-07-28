import { KIDR_TEMPLATE } from '@akademiq/shared';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { getAccessToken } from '../../lib/api';
import { api, ApiRequestError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { Modal } from '../../components/ui/Modal';
import { ReportsPanel } from './ReportsPanel';

const CURSOR_COLORS = ['#1d4ed8', '#b42318', '#067647', '#7c3aed', '#c2410c', '#0e7490'];

function colorFor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return CURSOR_COLORS[Math.abs(hash) % CURSOR_COLORS.length];
}

const SECTION_RE = /^([A-D](?:\.\d+)*)\.?\s/;

/** Finds the KIDR section code of the heading nearest above the selection. */
function currentSectionCode(editor: Editor): string | null {
  const { from } = editor.state.selection;
  let code: string | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (pos > from) return false;
    if (node.type.name === 'heading') {
      const match = SECTION_RE.exec(node.textContent);
      if (match) code = match[1];
      else if (node.textContent.startsWith('SONUÇ')) code = 'SONUC';
    }
    return true;
  });
  return code;
}

/** Reads an SSE POST stream and forwards text deltas. */
async function streamAi(
  path: string,
  body: unknown,
  universityId: string | null,
  onDelta: (text: string) => void,
): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (universityId) headers['x-university-id'] = universityId;
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) throw new Error('AI isteği başarısız.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const json = JSON.parse(payload) as { delta?: string; error?: string };
        if (json.error) throw new Error(json.error);
        if (json.delta) onDelta(json.delta);
      } catch (e) {
        if (e instanceof Error && e.message !== 'Unexpected end of JSON input') throw e;
      }
    }
  }
}

interface MenuState {
  x: number;
  y: number;
}

export function KidrEditor({ docId, onBack }: { docId: string; onBack: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStreamText, setAiStreamText] = useState<string | null>(null);
  const [fillAllProgress, setFillAllProgress] = useState<
    { code: string; title: string; status: 'pending' | 'running' | 'done' | 'failed' }[] | null
  >(null);
  const [command, setCommand] = useState('');
  const [connected, setConnected] = useState(false);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [blame, setBlame] = useState<Array<{ top: number; name: string }>>([]);
  const universityId = localStorage.getItem('akademiq-active-university');
  const editorWrapRef = useRef<HTMLDivElement>(null);

  const { ydoc, provider } = useMemo(() => {
    const doc = new Y.Doc();
    const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
    const p = new WebsocketProvider(`${wsProto}://${location.host}/yjs`, docId, doc, {
      params: { doc: docId, token: getAccessToken() ?? '' },
    });
    return { ydoc: doc, provider: p };
  }, [docId]);

  useEffect(() => {
    const onStatus = ({ status }: { status: string }) => setConnected(status === 'connected');
    provider.on('status', onStatus);
    return () => {
      provider.off('status', onStatus);
      provider.destroy();
      ydoc.destroy();
    };
  }, [provider, ydoc]);

  const displayName = `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || 'Anonim';

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ history: false }),
        Collaboration.configure({ document: ydoc }),
        CollaborationCursor.configure({
          provider,
          user: { name: displayName, color: colorFor(displayName) },
        }),
      ],
      editorProps: {
        attributes: {
          class:
            'prose prose-sm max-w-none focus:outline-none min-h-[60vh] px-6 py-4 text-text',
        },
      },
    },
    [ydoc, provider],
  );

  // ----- Satır yazarlığı görsel katmanı (project.md §7.4) -----
  const blameMap = useMemo(() => ydoc.getMap<string>('blame'), [ydoc]);

  const refreshBlame = useCallback(() => {
    if (!editor || !editorWrapRef.current) return;
    const wrapRect = editorWrapRef.current.getBoundingClientRect();
    const labels: Array<{ top: number; name: string }> = [];
    let index = 0;
    editor.state.doc.forEach((_node, offset) => {
      const name = blameMap.get(String(index));
      if (name) {
        try {
          const dom = editor.view.nodeDOM(offset) as HTMLElement | null;
          if (dom?.getBoundingClientRect) {
            labels.push({ top: dom.getBoundingClientRect().top - wrapRect.top, name });
          }
        } catch {
          // node not rendered yet
        }
      }
      index += 1;
    });
    setBlame(labels);
  }, [editor, blameMap]);

  useEffect(() => {
    if (!editor) return;
    const onUpdate = ({ transaction }: { transaction: { docChanged: boolean; getMeta: (k: string) => unknown } }) => {
      if (transaction.docChanged && !transaction.getMeta('y-sync$')) {
        // Local edit → stamp the current top-level block with the author name.
        const { from } = editor.state.selection;
        let index = 0;
        let target = 0;
        editor.state.doc.forEach((node, offset) => {
          if (offset <= from) target = index;
          index += 1;
          void node;
        });
        blameMap.set(String(target), displayName);
      }
      setTimeout(refreshBlame, 120);
    };
    editor.on('update', onUpdate);
    const observer = blameMap.observe ? blameMap.observe.bind(blameMap) : null;
    if (observer) blameMap.observe(() => setTimeout(refreshBlame, 120));
    setTimeout(refreshBlame, 400);
    return () => {
      editor.off('update', onUpdate);
    };
  }, [editor, blameMap, displayName, refreshBlame]);

  // ----- Şablonu çek (§7.2) -----
  function pullTemplate() {
    if (!editor) return;
    const content = KIDR_TEMPLATE.map((s) => {
      const level = s.code === 'SONUC' || !s.code.includes('.') ? 1 : 2;
      const label = s.code === 'SONUC' ? s.title : `${s.code}. ${s.title}`;
      return `<h${level}>${label}</h${level}><p></p>`;
    }).join('');
    editor.chain().focus().insertContent(content).run();
    toast('success', 'YÖKAK KİDR şablonu editöre eklendi.');
  }

  // ----- Sağ tık menüsü işlemleri (§7.2) -----
  function selectedText(): string {
    if (!editor) return '';
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, '\n');
  }

  async function menuCut() {
    const text = selectedText();
    await navigator.clipboard.writeText(text);
    editor?.chain().focus().deleteSelection().run();
  }

  async function menuCopy() {
    await navigator.clipboard.writeText(selectedText());
  }

  async function menuPaste(plain: boolean) {
    try {
      const text = await navigator.clipboard.readText();
      if (plain) {
        editor?.chain().focus().insertContent({ type: 'text', text }).run();
      } else {
        editor?.chain().focus().insertContent(text.split('\n\n').map((p) => `<p>${p}</p>`).join('')).run();
      }
    } catch {
      toast('error', 'Panoya erişilemedi. Tarayıcı izinlerini kontrol edin.');
    }
  }

  async function aiFix() {
    const text = selectedText();
    if (!text.trim()) {
      toast('info', 'Önce düzeltilecek metni seçin.');
      return;
    }
    setAiBusy(true);
    try {
      const res = await api<{ text: string }>('/kidr/ai/fix', { method: 'POST', body: { text } });
      editor
        ?.chain()
        .focus()
        .deleteSelection()
        .insertContent(res.text.split('\n\n').map((p) => `<p>${p}</p>`).join(''))
        .run();
      toast('success', 'Metin düzeltildi.');
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'AI düzeltme başarısız.');
    } finally {
      setAiBusy(false);
    }
  }

  async function aiAnalyze() {
    const text = selectedText() || editor?.getText() || '';
    if (!text.trim()) return;
    setAiBusy(true);
    try {
      const res = await api<{ analysis: string }>('/kidr/ai/analyze', {
        method: 'POST',
        body: { text: text.slice(0, 6000), sectionCode: editor ? currentSectionCode(editor) : null },
      });
      setAnalysis(res.analysis);
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'AI analizi başarısız.');
    } finally {
      setAiBusy(false);
    }
  }

  async function aiFillSection(code?: string | null) {
    const sectionCode = code ?? (editor ? currentSectionCode(editor) : null);
    if (!sectionCode) {
      toast('info', 'Bölüm bulunamadı. Önce şablonu çekin ve bir bölüme tıklayın.');
      return;
    }
    setAiBusy(true);
    setAiStreamText('');
    let full = '';
    try {
      await streamAi(
        '/kidr/ai/fill',
        { sectionCode, currentText: selectedText() },
        universityId,
        (delta) => {
          full += delta;
          setAiStreamText(full);
        },
      );
      editor
        ?.chain()
        .focus()
        .insertContent(full.split('\n\n').filter(Boolean).map((p) => `<p>${p}</p>`).join(''))
        .run();
      toast('success', 'Bölüm metni eklendi.');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'AI doldurma başarısız.');
    } finally {
      setAiBusy(false);
      setAiStreamText(null);
    }
  }

  // ----- "Üniversitemiz özelinde doldur" — bölüm bölüm kuyruk (§7.2/§20) -----
  async function aiFillAll() {
    if (!editor) return;
    const sections = KIDR_TEMPLATE.filter((s) => s.code.includes('.') || s.code === 'SONUC');
    setFillAllProgress(sections.map((s) => ({ code: s.code, title: s.title, status: 'pending' })));

    for (const section of sections) {
      setFillAllProgress((prev) =>
        prev?.map((p) => (p.code === section.code ? { ...p, status: 'running' } : p)) ?? null,
      );
      try {
        let full = '';
        await streamAi(
          '/kidr/ai/fill',
          { sectionCode: section.code },
          universityId,
          (delta) => {
            full += delta;
          },
        );
        // Metni ilgili başlığın altına yerleştir.
        let insertPos: number | null = null;
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'heading') {
            const match = SECTION_RE.exec(node.textContent);
            const codeOf = match ? match[1] : node.textContent.startsWith('SONUÇ') ? 'SONUC' : null;
            if (codeOf === section.code) insertPos = pos + node.nodeSize;
          }
          return true;
        });
        const html = full.split('\n\n').filter(Boolean).map((p) => `<p>${p}</p>`).join('');
        if (insertPos !== null) {
          editor.chain().insertContentAt(insertPos, html).run();
        } else {
          editor.chain().insertContent(html).run();
        }
        setFillAllProgress((prev) =>
          prev?.map((p) => (p.code === section.code ? { ...p, status: 'done' } : p)) ?? null,
        );
      } catch {
        setFillAllProgress((prev) =>
          prev?.map((p) => (p.code === section.code ? { ...p, status: 'failed' } : p)) ?? null,
        );
      }
    }
    toast('success', 'Şablon doldurma tamamlandı.');
  }

  function runCommand() {
    const normalized = command.trim().toLocaleLowerCase('tr');
    setCommand('');
    if (normalized.includes('doldur')) {
      if (normalized.includes('üniversite') || normalized.includes('özelinde') || normalized.includes('tamam')) {
        void aiFillAll();
      } else {
        void aiFillSection();
      }
    } else if (normalized.includes('analiz')) {
      void aiAnalyze();
    } else if (normalized.includes('düzelt')) {
      void aiFix();
    } else {
      toast('info', 'Komutlar: "Üniversitemiz özelinde doldur", "analiz et", "düzelt", "doldur".');
    }
  }

  const menuItems = [
    { label: 'Kes', action: menuCut },
    { label: 'Kopyala', action: menuCopy },
    { label: 'Yapıştır', action: () => menuPaste(false) },
    { label: 'Düz Yapıştır', action: () => menuPaste(true) },
    { divider: true },
    { label: '✨ Düzelt', action: aiFix },
    { label: '🔍 Analiz Et', action: aiAnalyze },
    { label: '📝 Doldur', action: () => aiFillSection() },
  ] as Array<{ label?: string; action?: () => void | Promise<void>; divider?: boolean }>;

  return (
    // Masaüstünde sayfa tam ekran yüksekliğinde sabitlenir: editör kendi
    // içinde kayar, sağdaki rapor paneli de kendi alanında kalır (panelde
    // kaydırmak ortadaki editörü oynatmasın).
    <div className="flex min-h-full flex-col lg:h-screen lg:min-h-0 lg:overflow-hidden">
      {/* Üst çubuk — Şablonu Çek solda, Raporları Listele sağda (kullanıcı isteği) */}
      <div className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2.5">
        <div className="flex items-center gap-2">
          <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" onClick={onBack}>
            ←
          </button>
          <span
            className={`h-2 w-2 rounded-full ${connected ? 'bg-success' : 'bg-danger'}`}
            title={connected ? 'Bağlı — gerçek zamanlı' : 'Bağlantı bekleniyor'}
          />
          <button type="button" className="btn-ghost !py-1.5 text-xs" onClick={pullTemplate}>
            📋 Şablonu Çek
          </button>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className={`btn-ghost !py-1.5 text-xs ${reportsOpen ? '!text-primary' : ''}`}
            onClick={() => setReportsOpen((o) => !o)}
          >
            🗂 Raporları Listele
          </button>
          <button
            type="button"
            className="btn-primary !w-auto !py-1.5 text-xs"
            onClick={aiFillAll}
            disabled={aiBusy || fillAllProgress !== null}
          >
            ⚡ Üniversitemiz Özelinde Doldur
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Editör */}
        <div
          className="relative min-w-0 flex-1 overflow-y-auto overscroll-contain"
          ref={editorWrapRef}
        >
          <div
            onContextMenu={(e) => {
              // Tarayıcı menüsü değil, tamamen özel menü (§7.2).
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY });
            }}
            onClick={() => setMenu(null)}
          >
            <EditorContent editor={editor} />
          </div>
          {/* Satır yazarlığı — soluk etiketler, içerikten bağımsız görsel katman */}
          <div className="pointer-events-none absolute inset-y-0 right-2 hidden w-28 lg:block">
            {blame.map((b, i) => (
              <div
                key={i}
                className="absolute right-0 truncate text-[9px] italic text-text-muted/50"
                style={{ top: b.top + 4 }}
              >
                {b.name}
              </div>
            ))}
          </div>
        </div>

        {/* Diğer üniversite raporları paneli (§7.3) */}
        <ReportsPanel
          open={reportsOpen}
          onClose={() => setReportsOpen(false)}
          getCurrentSection={() => (editor ? currentSectionCode(editor) : null)}
        />
      </div>

      {/* Alt AI komut kutusu (§7.2) */}
      <div className="border-t border-border bg-surface px-4 py-2.5">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            runCommand();
          }}
        >
          <input
            className="field !py-2 text-xs"
            placeholder='AI komutu yazın — örn. "Üniversitemiz özelinde doldur"'
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            disabled={aiBusy}
          />
          <button type="submit" className="btn-primary !w-auto !py-2 text-xs" disabled={aiBusy}>
            {aiBusy ? '…' : 'Gönder'}
          </button>
        </form>
      </div>

      {/* Özel sağ tık menüsü */}
      <AnimatePresence>
        {menu ? (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => e.preventDefault()} />
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.1 }}
              className="fixed z-50 w-44 rounded-lg border border-border bg-surface py-1 shadow-2xl"
              style={{ left: Math.min(menu.x, window.innerWidth - 190), top: Math.min(menu.y, window.innerHeight - 260) }}
            >
              {menuItems.map((item, i) =>
                item.divider ? (
                  <div key={i} className="my-1 border-t border-border" />
                ) : (
                  <button
                    key={i}
                    type="button"
                    className="block w-full px-3.5 py-1.5 text-left text-xs transition hover:bg-surface-2"
                    onClick={() => {
                      setMenu(null);
                      void item.action?.();
                    }}
                  >
                    {item.label}
                  </button>
                ),
              )}
            </motion.div>
          </>
        ) : null}
      </AnimatePresence>

      {/* AI analiz modalı */}
      <Modal open={analysis !== null} onClose={() => setAnalysis(null)} title="AI Analizi" wide>
        <div className="whitespace-pre-wrap text-sm leading-relaxed text-text-muted">{analysis}</div>
      </Modal>

      {/* Bölüm doldurma canlı önizleme */}
      <Modal open={aiStreamText !== null} onClose={() => undefined} title="AI bölümü yazıyor…">
        <div className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-4 text-xs leading-relaxed">
          {aiStreamText}
          <span className="animate-pulse">▍</span>
        </div>
      </Modal>

      {/* Tam şablon doldurma ilerlemesi */}
      <Modal
        open={fillAllProgress !== null}
        onClose={() => {
          if (fillAllProgress?.every((p) => p.status === 'done' || p.status === 'failed')) {
            setFillAllProgress(null);
          }
        }}
        title="Üniversitemiz Özelinde Doldur"
      >
        <ul className="max-h-80 space-y-1.5 overflow-y-auto">
          {fillAllProgress?.map((p) => (
            <li key={p.code} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate">
                {p.code === 'SONUC' ? p.title : `${p.code} ${p.title}`}
              </span>
              <span className="shrink-0">
                {p.status === 'pending' ? (
                  <span className="text-text-muted">Bekliyor</span>
                ) : p.status === 'running' ? (
                  <span className="animate-pulse text-primary">Yazılıyor…</span>
                ) : p.status === 'done' ? (
                  <span className="text-success">✓</span>
                ) : (
                  <span className="text-danger">✕</span>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[10px] leading-relaxed text-text-muted">
          Ücretsiz AI kotası nedeniyle bölümler sırayla ve aralıklı yazılır; bu işlem birkaç
          dakika sürebilir.
        </p>
      </Modal>
    </div>
  );
}
