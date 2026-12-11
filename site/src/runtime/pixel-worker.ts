/// <reference lib="webworker" />
import type { PixelJobRequest } from '@ptp/lab-contract/pixel';
import { pixel } from '@ptp/physics';

const dispatch = pixel.createPixelDispatcher(() => performance.now());

self.addEventListener('message', (event: MessageEvent<PixelJobRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  const result = dispatch(msg);
  if (!result) return;
  if (result.t === 'done') {
    const transfers = result.outputs.map((buf) => buf.buffer);
    self.postMessage(result, transfers);
  } else {
    self.postMessage(result);
  }
});
