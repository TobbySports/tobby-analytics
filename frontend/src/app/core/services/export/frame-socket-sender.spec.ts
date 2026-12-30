import { describe, expect, it } from 'vitest';
import { FrameSocketSender } from './frame-socket-sender';

class FakeSocket {
  binaryType = '';
  sent: unknown[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) { queueMicrotask(() => this.onopen?.()); }
  send(data: unknown): void { this.sent.push(data instanceof Uint8Array ? data.slice() : data); }
  close(): void { this.closed = true; }
  reply(data: string): void { this.onmessage?.({ data }); }
}

async function openSender(window = 2) {
  let socket!: FakeSocket;
  const sender = await FrameSocketSender.open({ port: 4321, token: 'secreto' }, window, (url) => (socket = new FakeSocket(url)) as unknown as WebSocket);
  return { sender, socket };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('FrameSocketSender', () => {
  const info = { port: 4321, token: 'secreto', sharedSlots: 3 };
  class View extends EventTarget {
    released = 0;
    releaseBuffer() { this.released++; }
    offer(data: ArrayBuffer, port = info.port) {
      this.dispatchEvent(Object.assign(new Event('sharedbufferreceived'), {
        additionalData: { tobbyExport: port, size: 2 }, getBuffer: () => data,
      }));
    }
  }

  it('espera el ok antes de reutilizar un espacio compartido y libera la vista', async () => {
    const { sender, socket } = await openSender(8);
    const view = new View();
    const data = new ArrayBuffer(6);
    const negotiation = sender.enableShared(info, view);
    view.offer(data, 9999);
    expect(sender.shared).toBe(false);
    view.offer(data);
    await negotiation;
    await expect(sender.send(new Uint8Array(3))).rejects.toThrow('Tamaño');
    await sender.send(new Uint8Array([1, 2]));
    await sender.send(new Uint8Array([3, 4]));
    let ready = false;
    const third = sender.send(new Uint8Array([5, 6])).then(() => ready = true);
    await tick();
    expect(ready).toBe(false);
    expect([...new Uint8Array(data)]).toEqual([1, 2, 3, 4, 5, 6]);
    socket.reply('ok');
    await third;
    const fourth = sender.send(new Uint8Array([7, 8]));
    expect(socket.sent.slice(1)).toEqual(['shared', 'slot:0', 'slot:1', 'slot:2', 'slot:0']);
    expect([...new Uint8Array(data)]).toEqual([7, 8, 3, 4, 5, 6]);
    sender.close();
    await expect(fourth).rejects.toThrow('cerrado');
    sender.close();
    expect(view.released).toBe(1);
  });

  it('permite escribir directamente en el espacio libre y protege los pendientes', async () => {
    const { sender, socket } = await openSender(8);
    const view = new View();
    const data = new ArrayBuffer(6);
    const negotiation = sender.enableShared(info, view);
    view.offer(data);
    await negotiation;
    expect(() => sender.acquireShared(4)).toThrow();
    for (let i = 0; i < 2; i++) {
      const dest = sender.acquireShared(2);
      expect(dest.buffer).toBe(data);
      dest.set([i, i + 1]);
      await sender.send(dest);
    }
    const third = sender.send(sender.acquireShared(2));
    expect(() => sender.acquireShared(2)).toThrow();
    socket.reply('ok');
    await third;
    expect(sender.acquireShared(2).byteOffset).toBe(0);
    expect([...new Uint8Array(data)]).toEqual([0, 1, 1, 2, 0, 0]);
    sender.close();
    expect(() => sender.acquireShared(2)).toThrow();
  });

  it('vuelve a mensajes binarios si WebView2 rechaza la vista', async () => {
    const { sender, socket } = await openSender();
    const pending = sender.enableShared(info, new View());
    socket.reply('fallback');
    await pending;
    await sender.send(new Uint8Array([9, 1]));
    expect(socket.sent[2]).toEqual(new Uint8Array([9, 1]));
    sender.close();
  });

  it('se presenta con el token y deja como mucho `window` cuadros sin confirmar', async () => {
    const { sender, socket } = await openSender(2);
    expect(socket.url).toBe('ws://127.0.0.1:4321');
    expect(socket.sent[0]).toBe('secreto');
    const frame = new Uint8Array([1, 2, 3]);
    await sender.send(frame); // 1 en vuelo: vuelve enseguida
    let second = false;
    const pending = sender.send(frame).then(() => (second = true));
    await tick();
    expect(second).toBe(false); // 2 en vuelo: espera una confirmación
    socket.reply('ok');
    await pending;
    expect(second).toBe(true);
    // El búfer se puede reutilizar: el socket guardó su propia copia.
    frame[0] = 9;
    expect((socket.sent[1] as Uint8Array)[0]).toBe(1);
    const flushed = sender.flush();
    socket.reply('ok');
    await flushed;
    sender.close();
    expect(socket.closed).toBe(true);
  });

  it('un error de Rust o un cierre inesperado cortan el envío con un mensaje útil', async () => {
    const { sender, socket } = await openSender(1);
    const pending = sender.send(new Uint8Array(4));
    socket.reply('error: FFmpeg dejo de recibir cuadros');
    await expect(pending).rejects.toThrow('FFmpeg dejo de recibir cuadros');
    await expect(sender.send(new Uint8Array(4))).rejects.toThrow('FFmpeg dejo de recibir cuadros');

    const other = await openSender(1);
    const waiting = other.sender.send(new Uint8Array(4));
    other.socket.onclose?.();
    await expect(waiting).rejects.toThrow('Se cerró el canal');
  });

  it('un tramo sin dibujos se pide por texto, avisa el avance y espera el final', async () => {
    const { sender, socket } = await openSender(2);
    await sender.send(new Uint8Array(4));
    const steps: number[] = [];
    let done = false;
    const copy = sender.copyVideo('C:/v.mp4', 12.5, 30, (n) => steps.push(n)).then(() => (done = true));
    await tick();
    expect(socket.sent).toHaveLength(2); // primero terminan los cuadros dibujados
    socket.reply('ok');
    await tick();
    expect(JSON.parse(socket.sent[2] as string)).toEqual({ path: 'C:/v.mp4', seconds: 12.5, frames: 30 });
    socket.reply('copied:10');
    socket.reply('copied:30');
    await tick();
    expect(done).toBe(false);
    socket.reply('ok');
    await copy;
    expect(steps).toEqual([10, 30]);
    const failed = sender.copyVideo('C:/no.mp4', 0, 1, () => undefined);
    await tick();
    socket.reply('error: no existe el video');
    await expect(failed).rejects.toThrow('no existe el video');
  });

  it('falla si no se puede conectar', async () => {
    const factory = (url: string) => {
      const socket = new FakeSocket(url);
      socket.onopen = null;
      queueMicrotask(() => socket.onerror?.());
      Object.defineProperty(socket, 'onopen', { set() {}, get: () => null });
      return socket as unknown as WebSocket;
    };
    await expect(FrameSocketSender.open({ port: 1, token: 't' }, 2, factory)).rejects.toThrow('No se pudo abrir');
  });
});
