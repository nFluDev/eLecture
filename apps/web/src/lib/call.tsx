import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router';
import { api, getAccessToken } from './api';
import { useAuth } from './auth';
import { useToast } from './toast';

export type ShareMode = 'site' | 'page' | 'off';

export interface CallPeer {
  connId: string;
  name: string;
  stream: MediaStream | null;
}

interface IncomingCall {
  room: string;
  kind: string;
  fromUserId: string;
  fromName: string;
}

interface ChatEntry {
  id: string;
  senderId: string;
  senderName: string;
  content: string;
  createdAt: string;
}

interface CallContextValue {
  connected: boolean;
  incoming: IncomingCall | null;
  inCall: boolean;
  room: string | null;
  peers: CallPeer[];
  muted: boolean;
  shareMode: ShareMode;
  /** 'page' modunda paylaşılan sayfadan uzaktayken true (yayın duraklı). */
  sharePaused: boolean;
  recording: boolean;
  chat: ChatEntry[];
  startCall: (userIds: string[]) => Promise<void>;
  /** Bildirim üzerinden hâlâ aktif bir odaya katılma (§8). */
  joinCall: (room: string) => Promise<void>;
  acceptIncoming: () => Promise<void>;
  rejectIncoming: () => void;
  hangup: () => void;
  toggleMute: () => void;
  startShare: (mode: Exclude<ShareMode, 'off'>) => Promise<void>;
  setShareModeLive: (mode: Exclude<ShareMode, 'off'>) => void;
  stopShare: () => void;
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<void>;
  sendChat: (content: string) => void;
}

const Ctx = createContext<CallContextValue | null>(null);

export function useCall(): CallContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useCall must be used within CallProvider');
  return ctx;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    // TURN bilgileri env'den geliyorsa eklenir (project.md §8)
    ...(import.meta.env.VITE_TURN_URL
      ? [
          {
            urls: import.meta.env.VITE_TURN_URL as string,
            username: (import.meta.env.VITE_TURN_USER as string) ?? '',
            credential: (import.meta.env.VITE_TURN_PASS as string) ?? '',
          },
        ]
      : []),
  ],
};

/**
 * Site-wide call system (project.md §8): a persistent signaling socket, mesh
 * WebRTC (≤8 participants), two-mode screen share and client-side recording
 * (MediaRecorder → chunked upload, project.md §20).
 */
export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const location = useLocation();

  const wsRef = useRef<WebSocket | null>(null);
  const pcsRef = useRef(new Map<string, RTCPeerConnection>());
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const roomRef = useRef<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const recordStartRef = useRef(0);
  /** "Sadece bu sayfa" modunda paylaşımın bağlı olduğu sayfa yolu. */
  const [sharePage, setSharePage] = useState<string | null>(null);

  const [connected, setConnected] = useState(false);
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  const [peers, setPeers] = useState<CallPeer[]>([]);
  const [muted, setMuted] = useState(false);
  const [shareMode, setShareMode] = useState<ShareMode>('off');
  const [recording, setRecording] = useState(false);
  const [chat, setChat] = useState<ChatEntry[]>([]);

  const send = useCallback((message: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(message));
    }
  }, []);

  // ----- Peer connection helpers (mesh) -----

  const createPc = useCallback(
    (connId: string, name: string): RTCPeerConnection => {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcsRef.current.set(connId, pc);
      setPeers((prev) =>
        prev.some((p) => p.connId === connId)
          ? prev
          : [...prev, { connId, name, stream: null }],
      );

      for (const track of localStreamRef.current?.getTracks() ?? []) {
        pc.addTrack(track, localStreamRef.current!);
      }
      for (const track of screenStreamRef.current?.getTracks() ?? []) {
        pc.addTrack(track, screenStreamRef.current!);
      }

      pc.onicecandidate = (e) => {
        if (e.candidate && roomRef.current) {
          send({
            type: 'signal',
            room: roomRef.current,
            to: connId,
            payload: { candidate: e.candidate.toJSON() },
          });
        }
      };
      pc.ontrack = (e) => {
        const stream = e.streams[0] ?? new MediaStream([e.track]);
        setPeers((prev) =>
          prev.map((p) => (p.connId === connId ? { ...p, stream } : p)),
        );
      };
      pc.onnegotiationneeded = async () => {
        try {
          await pc.setLocalDescription(await pc.createOffer());
          if (roomRef.current) {
            send({
              type: 'signal',
              room: roomRef.current,
              to: connId,
              payload: { sdp: pc.localDescription },
            });
          }
        } catch {
          // renegotiation race; next negotiation will recover
        }
      };
      return pc;
    },
    [send],
  );

  const closeCall = useCallback(() => {
    for (const [, pc] of pcsRef.current) pc.close();
    pcsRef.current.clear();
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    roomRef.current = null;
    setRoom(null);
    setPeers([]);
    setShareMode('off');
    setSharePage(null);
    setChat([]);
  }, []);

  // ----- Signaling socket -----

  useEffect(() => {
    if (!user) return;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      const proto = location_protocol();
      const ws = new WebSocket(`${proto}://${window.location.host}/rtc?token=${getAccessToken() ?? ''}`);
      wsRef.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 4000);
      };
      ws.onmessage = async (event) => {
        const message = JSON.parse(event.data as string) as Record<string, unknown> & {
          type: string;
        };
        switch (message.type) {
          case 'incoming-call':
            setIncoming({
              room: message.room as string,
              kind: message.kind as string,
              fromUserId: message.fromUserId as string,
              fromName: message.fromName as string,
            });
            break;
          case 'room-peers': {
            // Yeni katılan taraf mevcut herkese offer başlatır.
            const list = message.peers as Array<{ connId: string; name: string }>;
            for (const peer of list) createPc(peer.connId, peer.name);
            break;
          }
          case 'peer-joined':
            createPc(message.connId as string, message.name as string);
            break;
          case 'peer-left': {
            const connId = message.connId as string;
            pcsRef.current.get(connId)?.close();
            pcsRef.current.delete(connId);
            setPeers((prev) => prev.filter((p) => p.connId !== connId));
            break;
          }
          case 'signal': {
            const from = message.from as string;
            const payload = message.payload as {
              sdp?: RTCSessionDescriptionInit;
              candidate?: RTCIceCandidateInit;
            };
            let pc = pcsRef.current.get(from);
            if (!pc) pc = createPc(from, 'Katılımcı');
            try {
              if (payload.sdp) {
                // Offer glare: iki taraf aynı anda offer üretirse kendi
                // bekleyen offer'ımızı geri alıp karşınınkini kabul ederiz —
                // aksi halde müzakere kilitlenip görüntü/ses hiç akmıyordu.
                if (payload.sdp.type === 'offer' && pc.signalingState !== 'stable') {
                  await pc.setLocalDescription({ type: 'rollback' }).catch(() => undefined);
                }
                await pc.setRemoteDescription(payload.sdp);
                if (payload.sdp.type === 'offer') {
                  await pc.setLocalDescription(await pc.createAnswer());
                  send({
                    type: 'signal',
                    room: roomRef.current,
                    to: from,
                    payload: { sdp: pc.localDescription },
                  });
                }
              } else if (payload.candidate) {
                await pc.addIceCandidate(payload.candidate);
              }
            } catch {
              // sinyal yarışı — sonraki negotiation toparlar
            }
            break;
          }
          case 'invite-response':
            if (message.accepted === false) {
              toast('info', `${message.fromName as string} aramayı reddetti.`);
            }
            break;
          case 'chat':
            setChat((prev) => [
              ...prev,
              {
                id: message.id as string,
                senderId: message.senderId as string,
                senderName: message.senderName as string,
                content: message.content as string,
                createdAt: message.createdAt as string,
              },
            ]);
            break;
          case 'room-full':
            toast('error', 'Arama odası dolu (en fazla 8 katılımcı).');
            break;
        }
      };
    }

    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // ----- Sayfa paylaşım modu (§8) -----
  // 'site': akış olduğu gibi gider (sekme yayını gezinmeyi zaten takip eder).
  // 'page': paylaşım başlatılan sayfadan ayrılınca yayın DURAKLAR (kare
  // dondurulur), sayfaya dönünce kendiliğinden sürer.
  const sharePaused =
    shareMode === 'page' && sharePage !== null && location.pathname !== sharePage;

  useEffect(() => {
    if (!screenStreamRef.current) return;
    const enabled = shareMode === 'site' || !sharePaused;
    for (const track of screenStreamRef.current.getVideoTracks()) {
      track.enabled = enabled;
    }
  }, [shareMode, sharePaused]);

  // ----- Public API -----

  const joinRoom = useCallback(
    async (roomId: string) => {
      // Önce önceki aramanın kalıntılarını temizle — aksi halde eski peer'lar
      // yeni aramada "hayalet katılımcı" olarak görünüyordu.
      if (roomRef.current && roomRef.current !== roomId) {
        send({ type: 'leave', room: roomRef.current });
      }
      for (const [, pc] of pcsRef.current) pc.close();
      pcsRef.current.clear();
      setPeers([]);
      setChat([]);
      if (!localStreamRef.current) {
        localStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      roomRef.current = roomId;
      setRoom(roomId);
      send({ type: 'join', room: roomId });
    },
    [send],
  );

  const joinCall = useCallback(
    async (roomId: string) => {
      try {
        await joinRoom(roomId);
      } catch {
        toast('error', 'Mikrofona erişilemedi. Tarayıcı izinlerini kontrol edin.');
      }
    },
    [joinRoom, toast],
  );

  const startCall = useCallback(
    async (userIds: string[]) => {
      try {
        const roomId = crypto.randomUUID();
        await joinRoom(roomId);
        for (const toUserId of userIds) {
          send({ type: 'invite', toUserId, room: roomId, kind: 'AUDIO' });
        }
        toast('info', 'Arama başlatıldı; katılımcılar bekleniyor.');
      } catch {
        toast('error', 'Mikrofona erişilemedi. Tarayıcı izinlerini kontrol edin.');
      }
    },
    [joinRoom, send, toast],
  );

  const acceptIncoming = useCallback(async () => {
    if (!incoming) return;
    try {
      await joinRoom(incoming.room);
      send({ type: 'invite-response', toUserId: incoming.fromUserId, room: incoming.room, accepted: true });
    } catch {
      toast('error', 'Mikrofona erişilemedi.');
    }
    setIncoming(null);
  }, [incoming, joinRoom, send, toast]);

  const rejectIncoming = useCallback(() => {
    if (!incoming) return;
    send({ type: 'invite-response', toUserId: incoming.fromUserId, room: incoming.room, accepted: false });
    setIncoming(null);
  }, [incoming, send]);

  const hangup = useCallback(() => {
    if (roomRef.current) send({ type: 'leave', room: roomRef.current });
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    closeCall();
  }, [send, closeCall]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      for (const track of localStreamRef.current?.getAudioTracks() ?? []) {
        track.enabled = !next;
      }
      return next;
    });
  }, []);

  const startShare = useCallback(
    async (mode: Exclude<ShareMode, 'off'>) => {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        screenStreamRef.current = stream;
        setSharePage(location.pathname);
        setShareMode(mode);
        for (const [, pc] of pcsRef.current) {
          for (const track of stream.getTracks()) pc.addTrack(track, stream);
        }
        if (roomRef.current) send({ type: 'share-mode', room: roomRef.current, mode });
        stream.getVideoTracks()[0]?.addEventListener('ended', () => stopShareInternal());
      } catch {
        toast('error', 'Ekran paylaşımı başlatılamadı.');
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [send, toast, location.pathname],
  );

  const stopShareInternal = useCallback(() => {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setShareMode('off');
    setSharePage(null);
    if (roomRef.current) send({ type: 'share-mode', room: roomRef.current, mode: 'off' });
  }, [send]);

  /** Yayın sırasında modlar arasında geçiş butonu (§8). */
  const setShareModeLive = useCallback(
    (mode: Exclude<ShareMode, 'off'>) => {
      setShareMode(mode);
      // "Bu sayfa" moduna geçişte referans sayfa, o an bakılan sayfadır.
      setSharePage(location.pathname);
      if (roomRef.current) send({ type: 'share-mode', room: roomRef.current, mode });
    },
    [send, location.pathname],
  );

  // ----- İstemci tarafı kayıt (§20): MediaRecorder + parçalı yükleme -----

  const startRecording = useCallback(async () => {
    const source = new MediaStream();
    for (const track of screenStreamRef.current?.getVideoTracks() ?? []) source.addTrack(track);
    for (const track of localStreamRef.current?.getAudioTracks() ?? []) source.addTrack(track);
    if (source.getTracks().length === 0) {
      toast('error', 'Kaydedilecek akış yok. Önce arama veya ekran paylaşımı başlatın.');
      return;
    }
    const { id } = await api<{ id: string }>('/recordings', { method: 'POST', body: {} });
    recordingIdRef.current = id;
    recordStartRef.current = Date.now();

    const recorder = new MediaRecorder(source, { mimeType: 'video/webm' });
    recorderRef.current = recorder;
    recorder.ondataavailable = async (e) => {
      if (e.data.size === 0 || !recordingIdRef.current) return;
      const form = new FormData();
      form.append('chunk', e.data, 'chunk.webm');
      await api(`/recordings/${recordingIdRef.current}/chunk`, {
        method: 'POST',
        body: form,
      }).catch(() => undefined);
    };
    recorder.onstop = async () => {
      if (!recordingIdRef.current) return;
      await api(`/recordings/${recordingIdRef.current}/finalize`, {
        method: 'POST',
        body: { duration: Math.round((Date.now() - recordStartRef.current) / 1000) },
      }).catch(() => undefined);
      recordingIdRef.current = null;
      setRecording(false);
      toast('success', 'Kayıt tamamlandı. Kayıtlar sayfasından erişebilirsiniz.');
    };
    recorder.start(5000); // 5 sn'lik chunk'lar sunucuya akar
    setRecording(true);
    toast('info', 'Oturum kaydı başladı.');
  }, [toast]);

  const stopRecording = useCallback(async () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }, []);

  const sendChat = useCallback(
    (content: string) => {
      if (roomRef.current) send({ type: 'chat', room: roomRef.current, content });
    },
    [send],
  );

  const value = useMemo<CallContextValue>(
    () => ({
      connected,
      incoming,
      inCall: room !== null,
      room,
      peers,
      muted,
      shareMode,
      sharePaused,
      recording,
      chat,
      startCall,
      joinCall,
      acceptIncoming,
      rejectIncoming,
      hangup,
      toggleMute,
      startShare,
      setShareModeLive,
      stopShare: stopShareInternal,
      startRecording,
      stopRecording,
      sendChat,
    }),
    [
      connected, incoming, room, peers, muted, shareMode, sharePaused, recording, chat,
      startCall, joinCall, acceptIncoming, rejectIncoming, hangup, toggleMute,
      startShare, setShareModeLive, stopShareInternal, startRecording, stopRecording, sendChat,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function location_protocol(): string {
  return window.location.protocol === 'https:' ? 'wss' : 'ws';
}
