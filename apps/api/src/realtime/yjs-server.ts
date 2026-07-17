import { JwtService } from '@nestjs/jwt';
import { Logger } from '@nestjs/common';
import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { PrismaService } from '../prisma/prisma.service';
import { config } from '../config/config';
import type { AccessTokenPayload } from '../auth/auth.service';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const SAVE_DEBOUNCE_MS = 3000;

const logger = new Logger('YjsServer');

interface Room {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Set<WebSocket>;
  saveTimer: NodeJS.Timeout | null;
  loaded: Promise<void>;
}

/**
 * Collaborative editing backend for the KIDR editor (project.md §7.4):
 * y-websocket compatible sync + awareness over a raw ws server at /yjs.
 * Document state persists into kidr_documents.ydoc (debounced).
 */
export function attachYjsServer(server: Server, prisma: PrismaService): void {
  const wss = new WebSocketServer({ noServer: true });
  const jwt = new JwtService({ secret: config.jwtSecret });
  const rooms = new Map<string, Room>();

  function getRoom(docId: string): Room {
    let room = rooms.get(docId);
    if (room) return room;
    const doc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);
    room = {
      doc,
      awareness,
      conns: new Set(),
      saveTimer: null,
      loaded: prisma.kidrDocument
        .findUnique({ where: { id: docId }, select: { ydoc: true } })
        .then((record) => {
          if (record?.ydoc && record.ydoc.length > 0) {
            Y.applyUpdate(doc, new Uint8Array(record.ydoc));
          }
        })
        .catch((e) => logger.error(`Doküman yüklenemedi (${docId}): ${e}`)),
    };
    rooms.set(docId, room);

    doc.on('update', (update: Uint8Array, origin: unknown) => {
      // Broadcast to every peer except the producing connection.
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const payload = encoding.toUint8Array(encoder);
      for (const conn of room!.conns) {
        if (conn !== origin && conn.readyState === WebSocket.OPEN) conn.send(payload);
      }
      scheduleSave(docId, room!);
    });

    room.awareness.on(
      'update',
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const changed = [...added, ...updated, ...removed];
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(room!.awareness, changed),
        );
        const payload = encoding.toUint8Array(encoder);
        for (const conn of room!.conns) {
          if (conn !== origin && conn.readyState === WebSocket.OPEN) conn.send(payload);
        }
      },
    );
    return room;
  }

  function scheduleSave(docId: string, room: Room): void {
    if (room.saveTimer) clearTimeout(room.saveTimer);
    room.saveTimer = setTimeout(() => {
      const state = Buffer.from(Y.encodeStateAsUpdate(room.doc));
      prisma.kidrDocument
        .update({ where: { id: docId }, data: { ydoc: state } })
        .catch((e) => logger.error(`Doküman kaydedilemedi (${docId}): ${e}`));
    }, SAVE_DEBOUNCE_MS);
  }

  server.on('upgrade', async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '', 'http://localhost');
    if (!url.pathname.startsWith('/yjs')) return; // other upgrade handlers may claim it

    try {
      const token = url.searchParams.get('token') ?? '';
      const docId = url.searchParams.get('doc') ?? '';
      const payload = await jwt.verifyAsync<AccessTokenPayload>(token);
      const document = await prisma.kidrDocument.findUnique({
        where: { id: docId },
        select: { id: true, universityId: true, ownerId: true },
      });
      if (!document) throw new Error('doc-not-found');
      if (document.universityId) {
        // WS connections re-verify membership too (project.md §15).
        const membership = await prisma.membership.findUnique({
          where: {
            userId_universityId: {
              userId: payload.sub,
              universityId: document.universityId,
            },
          },
        });
        if (!membership) throw new Error('forbidden');
      } else if (document.ownerId !== payload.sub) {
        // Orphaned document (university deleted): only the owner may connect.
        throw new Error('forbidden');
      }
      wss.handleUpgrade(request, socket, head, (ws) => handleConnection(ws, docId));
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  function handleConnection(ws: WebSocket, docId: string): void {
    const room = getRoom(docId);
    room.conns.add(ws);
    ws.binaryType = 'arraybuffer';

    void room.loaded.then(() => {
      // Initial handshake: SyncStep1 + current awareness states.
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, room.doc);
      ws.send(encoding.toUint8Array(encoder));

      const states = room.awareness.getStates();
      if (states.size > 0) {
        const awarenessEncoder = encoding.createEncoder();
        encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          awarenessEncoder,
          awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]),
        );
        ws.send(encoding.toUint8Array(awarenessEncoder));
      }
    });

    ws.on('message', (data: ArrayBuffer | Buffer) => {
      try {
        const message = new Uint8Array(data instanceof ArrayBuffer ? data : data);
        const decoder = decoding.createDecoder(message);
        const encoder = encoding.createEncoder();
        const messageType = decoding.readVarUint(decoder);
        switch (messageType) {
          case MESSAGE_SYNC: {
            encoding.writeVarUint(encoder, MESSAGE_SYNC);
            syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
            if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
            break;
          }
          case MESSAGE_AWARENESS: {
            awarenessProtocol.applyAwarenessUpdate(
              room.awareness,
              decoding.readVarUint8Array(decoder),
              ws,
            );
            break;
          }
        }
      } catch (e) {
        logger.warn(`Yjs mesaj hatası: ${e}`);
      }
    });

    ws.on('close', () => {
      room.conns.delete(ws);
      awarenessProtocol.removeAwarenessStates(
        room.awareness,
        [...room.awareness.getStates().keys()].filter(
          () => room.conns.size === 0,
        ),
        null,
      );
      if (room.conns.size === 0) {
        // Flush and release the room.
        if (room.saveTimer) clearTimeout(room.saveTimer);
        const state = Buffer.from(Y.encodeStateAsUpdate(room.doc));
        prisma.kidrDocument
          .update({ where: { id: docId }, data: { ydoc: state } })
          .catch(() => undefined)
          .finally(() => {
            room.doc.destroy();
            rooms.delete(docId);
          });
      }
    });
  }
}
