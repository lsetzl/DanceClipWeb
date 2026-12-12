// GUI版の motion_energy(ffmpeg fps=50,scale=64:36,format=gray の隣接フレーム差分)の移植。
// GUI版と違い、カメラの自動露出で画面全体の明るさが変わった分は差分から除く
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import { HZ } from './onset';

const W = 64, H = 36;

// 明るさごとに差分の中央値を引く。露出の変化は明るさに応じた一様なずれとして除かれ、
// 一部の画素だけが動く人の動きは残る(中央値は各組で差分の絶対値の和を最小にするので、元より大きくはならない)
const BINS = 8, MIN_BIN = 64;
const hist = new Int32Array((BINS + 1) * 511);

function median(h: Int32Array, base: number, count: number) {
  let acc = 0;
  for (let d = 0; d < 511; d++) {
    acc += h[base + d];
    if (acc * 2 >= count) return d - 255;
  }
  return 0;
}

export function frameDiff(prev: Uint8Array, cur: Uint8Array, compensate = true) {
  const n = prev.length;
  let s = 0;
  if (!compensate) {
    for (let i = 0; i < n; i++) s += Math.abs(cur[i] - prev[i]);
    return s;
  }
  hist.fill(0);
  const counts = new Int32Array(BINS);
  for (let i = 0; i < n; i++) {
    const d = cur[i] - prev[i] + 255, k = prev[i] >> 5;
    hist[k * 511 + d]++;
    hist[BINS * 511 + d]++;
    counts[k]++;
  }
  const all = median(hist, BINS * 511, n);
  const off = new Int32Array(BINS);
  for (let k = 0; k < BINS; k++) off[k] = counts[k] >= MIN_BIN ? median(hist, k * 511, counts[k]) : all;
  for (let i = 0; i < n; i++) s += Math.abs(cur[i] - prev[i] - off[prev[i] >> 5]);
  return s;
}

export async function motionEnergy(file: Blob, onProgress?: (f: number) => void, signal?: AbortSignal, compensate = true): Promise<Float32Array> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('no-video-track');
    const sink = new VideoSampleSink(track);
    const duration = await track.computeDuration();
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const slots: number[] = [];
    const grays: Uint8Array[] = [];
    for await (const s of sink.samples()) {
      if (signal?.aborted) {
        s.close();
        throw new DOMException('aborted', 'AbortError');
      }
      ctx.drawImage(s.toCanvasImageSource(), 0, 0, W, H);
      const t = s.timestamp;
      s.close();
      const px = ctx.getImageData(0, 0, W, H).data;
      const g = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) g[i] = 16 + 0.1826 * px[i * 4] + 0.6142 * px[i * 4 + 1] + 0.062 * px[i * 4 + 2] + 0.5;
      slots.push(Math.round(t * HZ));
      grays.push(g);
      onProgress?.(Math.min(1, t / duration));
    }
    if (grays.length < 2) return new Float32Array(0);

    // fps フィルタ(round=near)と同じく、50Hz の各コマにはその時刻までに来た最新のフレームを使う
    const n = Math.round(duration * HZ);
    const out = new Float32Array(Math.max(0, n - 1));
    let j = 0;
    let prev = grays[0];
    for (let k = 1; k < n; k++) {
      while (j + 1 < grays.length && slots[j + 1] <= k) j++;
      const cur = grays[j];
      if (cur !== prev) {
        out[k - 1] = frameDiff(prev, cur, compensate);
        prev = cur;
      }
    }
    return out;
  } finally {
    input.dispose();
  }
}
