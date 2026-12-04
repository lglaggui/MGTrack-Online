import type { Server as HttpServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import type { WsMessage } from '../shared/types.ts';

interface ClientMeta {
  ws: WebSocket;
  kind: 'workspace' | 'share';
  userId?: number;
  role?: string;
  shareToken?: string;
  deviceId?: number;
}

function parseCookie(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

export class WsHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ClientMeta>();

  attach(
    server: HttpServer,
    verifySessionToken: (token: string) => { userId: number; role: string } | null,
    verifyShareToken: (token: string) => { deviceId: number } | null
  ): void {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        return;
      }
      this.wss?.handleUpgrade(req, socket, head, (ws) => {
        this.wss?.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const queryToken = url.searchParams.get('token') || '';
      const cookieToken = parseCookie(req.headers.cookie, 'mgtrack_session');
      const token = queryToken || cookieToken;
      const shareToken = url.searchParams.get('shareToken') || '';

      let meta: ClientMeta | null = null;
      if (shareToken) {
        const share = verifyShareToken(shareToken);
        if (!share) {
          ws.close(4001, 'Invalid or expired share link');
          return;
        }
        meta = { ws, kind: 'share', shareToken, deviceId: share.deviceId };
      } else if (token) {
        const session = verifySessionToken(token);
        if (!session) {
          ws.close(4001, 'Unauthorized');
          return;
        }
        meta = {
          ws,
          kind: 'workspace',
          userId: session.userId,
          role: session.role,
        };
      } else {
        ws.close(4001, 'Authentication required');
        return;
      }

      this.clients.add(meta);
      this.sendTo(ws, { type: 'connected', server_time: new Date().toISOString() });

      ws.on('close', () => {
        if (meta) this.clients.delete(meta);
      });
      ws.on('error', () => {
        if (meta) this.clients.delete(meta);
      });
    });
  }

  private sendTo(ws: WebSocket, msg: WsMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  broadcastWorkspace(msg: WsMessage, targetDeviceId?: number, targetUserId?: number): void {
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.kind === 'workspace') {
        if (
          client.role === 'driver_agent' &&
          targetUserId !== undefined &&
          client.userId !== targetUserId &&
          msg.type === 'location:update'
        ) {
          continue;
        }
        this.sendTo(client.ws, msg);
      } else if (
        client.kind === 'share' &&
        targetDeviceId !== undefined &&
        client.deviceId === targetDeviceId &&
        (msg.type === 'location:update' || msg.type === 'geofence:event')
      ) {
        this.sendTo(client.ws, msg);
      }
    }
  }
}
