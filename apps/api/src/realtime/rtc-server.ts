import { JwtService } from '@nestjs/jwt';
import { Logger } from '@nestjs/common';
import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { PrismaService } from '../prisma/prisma.service';
import { config } from '../config/config';
import type { AccessTokenPayload } from '../auth/auth.service';

const MAX_PARTICIPANTS = Number(process.env.CALL_MAX_PARTICIPANTS ?? 8);

const logger = new Logger('RtcServer');

interface Peer {
  ws: WebSocket;
  userId: string;
  name: string;
  rooms: Set<string>;
}

type ClientMessage =
  | { type: 'join'; room: string }
  | { type: 'leave'; room: string }
  | { type: 'signal'; room: string; to: string; payload: unknown }
  | { type: 'invite'; toUserId: string; room: string; kind: string }
  | { type: 'invite-response'; toUserId: string; room: string; accepted: boolean }
  | { type: 'chat'; room: string; content: string }
  | { type: 'share-mode'; room: string; mode: 'site' | 'page' | 'off' }
  | { type: 'ping' };

/**
 * Site-wide signaling backbone (project.md §8): presence, call invites,
 * WebRTC mesh signaling (offer/answer/ice via `signal`), room chat and
 * screen-share mode announcements. JWT verified at upgrade; membership is
 * not room-scoped here because calls are user-to-user across the site,
 * while all actual data stays inside WebRTC media streams.
 */
export function attachRtcServer(server: Server, prisma: PrismaService): void {
  const wss = new WebSocketServer({ noServer: true });
  const jwt = new JwtService({ secret: config.jwtSecret });
  /** connectionId → peer (one user may hold multiple tabs). */
  const peers = new Map<string, Peer>();
  /** roomId → Set<connectionId> */
  const rooms = new Map<string, Set<string>>();
  /** roomId → call_logs.id — arama geçmişi kalıcılığı (§8). */
  const roomCalls = new Map<string, string>();
  let nextConnId = 1;

  async function ensureCallLog(room: string, kind = 'AUDIO'): Promise<string | null> {
    const existing = roomCalls.get(room);
    if (existing) return existing;
    try {
      const call = await prisma.callLog.create({ data: { kind } });
      roomCalls.set(room, call.id);
      return call.id;
    } catch (e) {
      logger.warn(`CallLog oluşturulamadı: ${e}`);
      return null;
    }
  }

  async function finishCallLog(room: string): Promise<void> {
    const callId = roomCalls.get(room);
    if (!callId) return;
    roomCalls.delete(room);
    try {
      const call = await prisma.callLog.update({
        where: { id: callId },
        data: { endedAt: new Date() },
        include: { participants: true },
      });
      const durationSec = Math.round((call.endedAt!.getTime() - call.startedAt.getTime()) / 1000);
      const minutes = Math.floor(durationSec / 60);
      const userIds = [...new Set(call.participants.map((p) => p.userId))];
      await prisma.notification.createMany({
        data: userIds.map((userId) => ({
          userId,
          type: 'CALL_ENDED',
          title: 'Görüşme sona erdi',
          body: `Süre: ${minutes} dk ${durationSec % 60} sn · ${userIds.length} katılımcı`,
          data: { callId, durationSec } as never,
        })),
      });
    } catch (e) {
      logger.warn(`CallLog kapatılamadı: ${e}`);
    }
  }

  function send(ws: WebSocket, message: Record<string, unknown>): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  function roomPeers(room: string): Array<{ connId: string; peer: Peer }> {
    const ids = rooms.get(room);
    if (!ids) return [];
    return [...ids]
      .map((connId) => ({ connId, peer: peers.get(connId)! }))
      .filter((entry) => entry.peer);
  }

  function broadcastRoom(room: string, message: Record<string, unknown>, exceptConnId?: string): void {
    for (const { connId, peer } of roomPeers(room)) {
      if (connId !== exceptConnId) send(peer.ws, message);
    }
  }

  function leaveRoom(connId: string, room: string): void {
    const ids = rooms.get(room);
    if (!ids) return;
    ids.delete(connId);
    const peer = peers.get(connId);
    peer?.rooms.delete(room);
    if (peer) {
      const callId = roomCalls.get(room);
      if (callId) {
        prisma.callLogParticipant
          .updateMany({
            where: { callId, userId: peer.userId, leftAt: null },
            data: { leftAt: new Date() },
          })
          .catch(() => undefined);
      }
    }
    if (ids.size === 0) {
      rooms.delete(room);
      void finishCallLog(room);
    }
    broadcastRoom(room, { type: 'peer-left', room, connId });
  }

  server.on('upgrade', async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '', 'http://localhost');
    if (!url.pathname.startsWith('/rtc')) return;
    try {
      const payload = await jwt.verifyAsync<AccessTokenPayload>(
        url.searchParams.get('token') ?? '',
      );
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, firstName: true, lastName: true },
      });
      if (!user) throw new Error('no-user');
      wss.handleUpgrade(request, socket, head, (ws) =>
        handleConnection(ws, user.id, `${user.firstName} ${user.lastName}`),
      );
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  function handleConnection(ws: WebSocket, userId: string, name: string): void {
    const connId = `c${nextConnId++}`;
    const peer: Peer = { ws, userId, name, rooms: new Set() };
    peers.set(connId, peer);
    send(ws, { type: 'welcome', connId, maxParticipants: MAX_PARTICIPANTS });

    ws.on('message', async (raw) => {
      let message: ClientMessage;
      try {
        message = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        return;
      }
      try {
        switch (message.type) {
          case 'ping':
            send(ws, { type: 'pong' });
            break;

          case 'join': {
            const ids = rooms.get(message.room) ?? new Set<string>();
            if (ids.size >= MAX_PARTICIPANTS) {
              send(ws, { type: 'room-full', room: message.room });
              return;
            }
            // Mevcut katılımcı listesi (yeni gelen offer başlatır — mesh).
            send(ws, {
              type: 'room-peers',
              room: message.room,
              peers: roomPeers(message.room).map(({ connId: id, peer: p }) => ({
                connId: id,
                userId: p.userId,
                name: p.name,
              })),
            });
            ids.add(connId);
            rooms.set(message.room, ids);
            peer.rooms.add(message.room);
            const callId = await ensureCallLog(message.room);
            if (callId) {
              await prisma.callLogParticipant
                .create({ data: { callId, userId } })
                .catch(() => undefined);
            }
            broadcastRoom(
              message.room,
              { type: 'peer-joined', room: message.room, connId, userId, name },
              connId,
            );
            break;
          }

          case 'leave':
            leaveRoom(connId, message.room);
            break;

          case 'signal': {
            const target = peers.get(message.to);
            if (target) {
              send(target.ws, {
                type: 'signal',
                room: message.room,
                from: connId,
                payload: message.payload,
              });
            }
            break;
          }

          case 'invite': {
            // Çevrimiçi tüm sekmelere davet ilet; bildirim de düş (§8).
            let delivered = false;
            for (const [, p] of peers) {
              if (p.userId === message.toUserId) {
                send(p.ws, {
                  type: 'incoming-call',
                  room: message.room,
                  kind: message.kind,
                  fromUserId: userId,
                  fromName: name,
                });
                delivered = true;
              }
            }
            await prisma.notification.create({
              data: {
                userId: message.toUserId,
                type: delivered ? 'CALL_INCOMING' : 'CALL_MISSED',
                title: delivered ? `${name} sizi arıyor` : `${name} sizi aradı (cevapsız)`,
                body: '',
                data: { room: message.room, kind: message.kind },
              },
            });
            break;
          }

          case 'invite-response': {
            for (const [, p] of peers) {
              if (p.userId === message.toUserId) {
                send(p.ws, {
                  type: 'invite-response',
                  room: message.room,
                  accepted: message.accepted,
                  fromName: name,
                });
              }
            }
            break;
          }

          case 'chat': {
            const content = message.content?.slice(0, 4000);
            if (!content?.trim()) return;
            const saved = await prisma.chatMessage.create({
              data: { roomId: message.room, senderId: userId, content },
            });
            broadcastRoom(message.room, {
              type: 'chat',
              room: message.room,
              id: saved.id,
              senderId: userId,
              senderName: name,
              content,
              createdAt: saved.createdAt.toISOString(),
            });
            break;
          }

          case 'share-mode':
            broadcastRoom(
              message.room,
              { type: 'share-mode', room: message.room, connId, mode: message.mode },
              connId,
            );
            break;
        }
      } catch (e) {
        logger.warn(`RTC mesaj hatası: ${e}`);
      }
    });

    ws.on('close', () => {
      for (const room of [...peer.rooms]) leaveRoom(connId, room);
      peers.delete(connId);
    });
  }
}
