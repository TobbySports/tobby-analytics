import { invoke } from '@tauri-apps/api/core';
import { expect, it, vi } from 'vitest';
import { writeInOrder } from './ordered-writes';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

it('el mismo archivo se escribe en orden, aunque una escritura falle; los demás no esperan', async () => {
  const finish: { reject: (error: Error) => void }[] = [];
  vi.mocked(invoke).mockImplementation(() => new Promise((_, reject) => finish.push({ reject })));
  const written = () => vi.mocked(invoke).mock.calls.map(([, args]) => (args as { content: string }).content);
  const first = writeInOrder('write_text_file', { path: 'a', content: 'a1' });
  void writeInOrder('write_text_file', { path: 'a', content: 'a2' }).catch(() => undefined);
  void writeInOrder('write_text_file', { path: 'b', content: 'b1' }).catch(() => undefined);
  expect(written()).toEqual(['a1', 'b1']);
  finish[0].reject(new Error('disco lleno'));
  await expect(first).rejects.toThrow('disco lleno');
  await vi.waitFor(() => expect(written()).toEqual(['a1', 'b1', 'a2']));
});
