import { describe, expect, it } from 'vitest';
import { FrameSourceClient } from './frame-source-client';

class FakeSocket {
  binaryType = '';
  sent: unknown[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) { queueMicrotask(() => this.onopen?.()); }
  send(data: unknown): void { this.sent.push(data); }
  close(): void { this.closed = true; }
  reply(data: unknown): void { this.onmessage?.({ data }); }
}

async function openClient() {
  let socket!: FakeSocket;
  const client = await FrameSourceClient.open({ port: 5555, token: 'secreto', width: 2, height: 1 }, (url) => (socket = new FakeSocket(url)) as unknown as WebSocket);
  return { client, socket };
}

describe('FrameSourceClient', () => {
  it('entrega en orden y limita la cola a dos solicitudes', async () => {
    const { client, socket } = await openClient();
    const first = client.frameAt(1);
    const second = client.frameAt(1.02);
    await expect(client.frameAt(1.04)).rejects.toThrow('dos cuadros');
    expect(socket.sent).toEqual(['secreto', '1.0000', '1.0200']);
    socket.reply(new Uint8Array([11]).buffer);
    socket.reply(new Uint8Array([22]).buffer);
    expect((await first)[0]).toBe(11);
    expect((await second)[0]).toBe(22);
    client.close();
  });

  it.each(['cancelar', 'error', 'desconectar'])('libera ambos pedidos al %s', async (modo) => {
    const { client, socket } = await openClient();
    const results = Promise.allSettled([client.frameAt(1), client.frameAt(1.02)]);
    if (modo === 'cancelar') client.close();
    if (modo === 'error') socket.reply('error: fin inesperado');
    if (modo === 'desconectar') socket.onclose?.();
    expect((await results).map(r => r.status)).toEqual(['rejected', 'rejected']);
    await expect(client.frameAt(2)).rejects.toThrow();
  });

  it('se presenta con el token, pide cada cuadro por su segundo y recibe los bytes', async () => {
    const { client, socket } = await openClient();
    expect(socket.url).toBe('ws://127.0.0.1:5555');
    expect(socket.sent[0]).toBe('secreto');
    const pending = client.frameAt(2440.5);
    expect(socket.sent[1]).toBe('2440.5000');
    socket.reply(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer);
    expect([...(await pending)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(client.width).toBe(2);
  });

  it('un error de Rust rechaza el pedido y los siguientes', async () => {
    const { client, socket } = await openClient();
    const pending = client.frameAt(1);
    socket.reply('error: el video no tiene cuadros en ese momento');
    await expect(pending).rejects.toThrow('el video no tiene cuadros en ese momento');
    await expect(client.frameAt(2)).rejects.toThrow('el video no tiene cuadros');
    client.close();
    expect(socket.closed).toBe(true);
  });
});
