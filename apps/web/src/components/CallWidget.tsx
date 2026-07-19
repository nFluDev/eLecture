import type { MemberItem } from '@akademiq/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCall, type CallPeer } from '../lib/call';
import { useUniversity } from '../lib/university';
import { Modal } from './ui/Modal';

function PeerAudio({ peer }: { peer: CallPeer }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hasVideo = peer.stream?.getVideoTracks().length ?? 0;

  useEffect(() => {
    if (audioRef.current && peer.stream) audioRef.current.srcObject = peer.stream;
    if (videoRef.current && peer.stream) videoRef.current.srcObject = peer.stream;
  }, [peer.stream]);

  return (
    <div className="rounded-lg bg-surface-2 p-2">
      <div className="truncate text-[10px] font-medium">{peer.name}</div>
      <audio ref={audioRef} autoPlay />
      {hasVideo ? (
        // Katılımcılar paylaşımı yalnızca video akışı olarak izler (§8)
        <video ref={videoRef} autoPlay playsInline className="mt-1.5 w-full rounded-md bg-black" />
      ) : null}
    </div>
  );
}

/** Floating in-call panel + incoming call modal + member picker (§8). */
export function CallWidget() {
  const { user } = useAuth();
  const { canSeeData } = useUniversity();
  const call = useCall();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [minimized, setMinimized] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerOpen || !canSeeData) return;
    api<MemberItem[]>('/members')
      .then((list) => setMembers(list.filter((m) => m.userId !== user?.id)))
      .catch(() => setMembers([]));
  }, [pickerOpen, canSeeData, user]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [call.chat]);

  return (
    <>
      {/* Arama başlat butonu */}
      {canSeeData && !call.inCall ? (
        <button
          type="button"
          className="fixed bottom-4 right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full bg-primary text-lg text-white shadow-xl transition hover:bg-primary-hover"
          onClick={() => {
            setSelected(new Set());
            setPickerOpen(true);
          }}
          title="Sesli arama başlat"
        >
          📞
        </button>
      ) : null}

      {/* Aktif arama paneli */}
      <AnimatePresence>
        {call.inCall ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-4 right-4 z-30 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <span className="h-2 w-2 animate-pulse rounded-full bg-success" />
                Görüşme · {call.peers.length + 1} kişi
              </span>
              <button
                type="button"
                className="text-xs text-text-muted hover:text-text"
                onClick={() => setMinimized((m) => !m)}
              >
                {minimized ? '▲' : '▼'}
              </button>
            </div>

            {!minimized ? (
              <div className="p-3">
                {call.sharePaused ? (
                  <div className="mb-2 rounded-lg border border-primary/40 bg-primary-soft/50 px-3 py-2 text-[10px] text-primary">
                    Yayın duraklatıldı — paylaştığınız sayfadan ayrıldınız. Sayfaya dönünce
                    otomatik sürer.
                  </div>
                ) : null}
                <div className="grid max-h-48 grid-cols-2 gap-1.5 overflow-y-auto">
                  <div className="rounded-lg bg-primary-soft p-2">
                    <div className="truncate text-[10px] font-medium text-primary">
                      Siz {call.muted ? '(sessiz)' : ''}
                    </div>
                  </div>
                  {call.peers.map((p) => (
                    <PeerAudio key={p.connId} peer={p} />
                  ))}
                </div>

                {/* Sohbet */}
                <div className="mt-2 max-h-40 min-h-16 space-y-1 overflow-y-auto rounded-lg bg-surface-2 p-2">
                  {call.chat.length === 0 ? (
                    <p className="text-[10px] text-text-muted">Yazılı sohbet…</p>
                  ) : (
                    call.chat.map((c) => (
                      <p key={c.id} className="text-[10px]">
                        <span className="font-semibold">{c.senderName}:</span> {c.content}
                      </p>
                    ))
                  )}
                  <div ref={chatEndRef} />
                </div>
                <form
                  className="mt-1.5 flex gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (chatInput.trim()) call.sendChat(chatInput.trim());
                    setChatInput('');
                  }}
                >
                  <input
                    className="field !px-2 !py-1 !text-[10px]"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Mesaj yazın…"
                  />
                </form>

                {/* Kontroller */}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    className={`btn-ghost !px-2.5 !py-1.5 text-[10px] ${call.muted ? '!text-danger' : ''}`}
                    onClick={call.toggleMute}
                  >
                    {call.muted ? '🔇 Aç' : '🎙 Sustur'}
                  </button>
                  {call.shareMode === 'off' ? (
                    <>
                      <button
                        type="button"
                        className="btn-ghost !px-2.5 !py-1.5 text-[10px]"
                        onClick={() => call.startShare('site')}
                        title="Sayfa değiştirdikçe izleyiciler de görür"
                      >
                        🖥 Tüm site
                      </button>
                      <button
                        type="button"
                        className="btn-ghost !px-2.5 !py-1.5 text-[10px]"
                        onClick={() => call.startShare('page')}
                        title="Yalnızca bu sayfa paylaşılır"
                      >
                        📄 Bu sayfa
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn-ghost !px-2.5 !py-1.5 text-[10px] !text-primary"
                        onClick={() =>
                          call.setShareModeLive(call.shareMode === 'site' ? 'page' : 'site')
                        }
                        title="Yayın sırasında mod değiştir (§8)"
                      >
                        ⇄ {call.shareMode === 'site' ? 'Tüm site' : 'Bu sayfa'}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost !px-2.5 !py-1.5 text-[10px]"
                        onClick={call.stopShare}
                      >
                        ⏹ Paylaşımı Bitir
                      </button>
                    </>
                  )}
                  {call.recording ? (
                    <button
                      type="button"
                      className="btn-ghost !px-2.5 !py-1.5 text-[10px] !text-danger"
                      onClick={call.stopRecording}
                    >
                      ⏺ Kaydı Durdur
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-ghost !px-2.5 !py-1.5 text-[10px]"
                      onClick={call.startRecording}
                    >
                      ⏺ Kaydet
                    </button>
                  )}
                  <button
                    type="button"
                    className="ml-auto rounded-lg bg-danger px-3 py-1.5 text-[10px] font-semibold text-white transition hover:opacity-90"
                    onClick={call.hangup}
                  >
                    📵 Kapat
                  </button>
                </div>
              </div>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Gelen arama modalı */}
      <Modal
        open={call.incoming !== null}
        onClose={call.rejectIncoming}
        title="Gelen Arama"
      >
        <div className="text-center">
          <div className="text-3xl">📞</div>
          <p className="mt-3 text-sm">
            <span className="font-semibold">{call.incoming?.fromName}</span> sizi arıyor.
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <button type="button" className="btn-primary !w-auto" onClick={call.acceptIncoming}>
              Kabul Et
            </button>
            <button type="button" className="btn-ghost !text-danger" onClick={call.rejectIncoming}>
              Reddet
            </button>
          </div>
        </div>
      </Modal>

      {/* Üye seçici */}
      <Modal open={pickerOpen} onClose={() => setPickerOpen(false)} title="Sesli Arama Başlat">
        {members.length === 0 ? (
          <p className="text-sm text-text-muted">Aranabilecek üye bulunamadı.</p>
        ) : (
          <>
            <ul className="max-h-64 space-y-1 overflow-y-auto">
              {members.map((m) => (
                <li key={m.userId}>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-surface-2">
                    <input
                      type="checkbox"
                      checked={selected.has(m.userId)}
                      onChange={() =>
                        setSelected((s) => {
                          const next = new Set(s);
                          if (next.has(m.userId)) next.delete(m.userId);
                          else next.add(m.userId);
                          return next;
                        })
                      }
                    />
                    <span className="text-sm">
                      {m.firstName} {m.lastName}
                      <span className="ml-1.5 text-xs text-text-muted">{m.email}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[10px] text-text-muted">
              Görüşmeler en fazla 8 katılımcı destekler.
            </p>
            <button
              type="button"
              className="btn-primary mt-3"
              disabled={selected.size === 0 || selected.size > 7}
              onClick={() => {
                setPickerOpen(false);
                call.startCall([...selected]);
              }}
            >
              Aramayı Başlat ({selected.size})
            </button>
          </>
        )}
      </Modal>
    </>
  );
}
