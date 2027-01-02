// 音を焼く Worker。1本ずつ受け取って Float32Array を返すだけ。
import { renderKey } from './recipes';

interface WorkerScope {
  onmessage: ((e: MessageEvent<{ key: string }>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  const { key } = e.data;
  try {
    const out = renderKey(key);
    scope.postMessage({ key, sr: out.sr, ch: out.ch }, out.ch.map((c) => c.buffer as ArrayBuffer));
  } catch (error) {
    scope.postMessage({ key, error: String(error) }, []);
  }
};
