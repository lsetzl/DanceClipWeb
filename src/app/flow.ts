// 作業の段階(① 選ぶ → ② 合わせる → ③ 範囲 → ④ 書き出す)と、② の中の小さな段階(動画の目印 → 曲の目印 → 確認)
import { t } from '../i18n';
import { changed } from './actions';
import { currentSongTime, currentVideoTime, P, video } from './player';
import { clamp, ready, S, type Step, type Sub } from './state';
import { viewFit, viewSet, viewTrim } from './timeline';
import { $, fmt, toast } from './ui';

const SNAP_KEY = 'dc.snap';
try {
  S.snap = localStorage.getItem(SNAP_KEY) !== '0';
} catch {
  // 保存できない環境では毎回オン
}

const anchor = () => (S.p!.anchor ??= { video_ms: null, audio_ms: null });

function viewAround(s: number, span: number) {
  viewSet(s - span / 2, s + span / 2);
}

// 狭い画面でも拍が見分けられる幅にする
const spanFor = (pxPerS: number, min: number, max: number) => clamp($('#cvMain').clientWidth / pxPerS, min, max);

function enterSub(sub: Sub) {
  const was = S.sub;
  S.sub = sub;
  if (was === 'song' && sub !== 'song') {
    P.stopSong();
    P.songOnly = false;
  }
  const a = anchor();
  if (sub === 'video') {
    P.pause();
    viewFit();
  } else if (sub === 'song') {
    P.pause();
    if (!P.songOnly) P.songPos = clamp(a.audio_ms != null ? a.audio_ms / 1000 : currentSongTime(), 0, S.aDur);
    P.songOnly = true;
    // 動画は目印のコマを出しておく(合わせたい瞬間を見ながら曲を聴ける)
    if (a.video_ms != null) video.currentTime = a.video_ms / 1000;
    viewAround(P.songPos, spanFor(60, 5, 20));
  } else {
    P.pause();
    if (a.audio_ms != null && a.video_ms != null) {
      P.seek(Math.max(0, a.video_ms / 1000 - 2));
      viewAround(a.audio_ms / 1000, spanFor(120, 3, 8));
    }
  }
  updateFlow();
}

export function goStep(step: Step, sub?: Sub) {
  if (step !== 'pick' && !ready()) return;
  if (S.step === 'sync' && step !== 'sync' && P.songOnly) {
    P.stopSong();
    P.songOnly = false;
  }
  S.step = step;
  document.body.dataset.step = step;
  S.loop = step === 'range';
  S.fadePreview = step !== 'sync';
  if (P.mode === 'linked') P.scheduleFade();
  if (step === 'sync') {
    const a = anchor();
    enterSub(sub ?? (a.video_ms == null ? 'video' : a.audio_ms == null ? 'song' : 'check'));
    return;
  }
  P.pause();
  if (step === 'range' || step === 'export') viewTrim();
  updateFlow();
}

// 素材がそろったら ② へ。続きから開いたときは確認から
export function afterLoad({ resumed = false } = {}) {
  if (!ready()) {
    goStep('pick');
    return;
  }
  const a = anchor();
  goStep('sync', resumed && (a.video_ms == null || a.audio_ms == null) ? 'check' : undefined);
}

export function goSub(sub: Sub) {
  if (S.step !== 'sync') goStep('sync', sub);
  else enterSub(sub);
}

function nearestBeat(s: number) {
  const b = S.beats;
  if (!b?.length) return s;
  return b.reduce((x, y) => (Math.abs(y - s) < Math.abs(x - s) ? y : x));
}

function applyAnchor() {
  const a = anchor();
  if (a.video_ms == null || a.audio_ms == null) return;
  S.p!.video_ref_ms = a.video_ms;
  S.p!.audio_ref_ms = a.audio_ms;
  changed({ sync: true });
}

export function setVideoMark() {
  if (!ready()) return;
  P.pause();
  const ms = Math.round(currentVideoTime() * 1000);
  anchor().video_ms = ms;
  toast(t('mark.videoSet', { t: fmt(ms / 1000) }));
  applyAnchor();
  enterSub(anchor().audio_ms == null ? 'song' : 'check');
}

export function setSongMark() {
  if (!ready()) return;
  const raw = currentSongTime();
  P.stopSong();
  const s = S.snap ? nearestBeat(raw) : raw;
  const ms = Math.round(s * 1000);
  anchor().audio_ms = ms;
  P.songPos = s;
  toast(t(S.snap ? 'mark.songSetSnap' : 'mark.songSet', { t: fmt(s) }));
  applyAnchor();
  enterSub(anchor().video_ms == null ? 'video' : 'check');
}

export function setMarkForSub() {
  if (S.step !== 'sync') return;
  if (S.sub === 'video') setVideoMark();
  else if (S.sub === 'song') setSongMark();
}

export function frameStep(d: number) {
  P.pause();
  P.seek(currentVideoTime() + d / S.fps);
}

export function setSnap(on: boolean) {
  S.snap = on;
  try {
    localStorage.setItem(SNAP_KEY, on ? '1' : '0');
  } catch {
    // 同上
  }
  updateFlow();
}

export function nextStep() {
  if (S.step === 'pick') goStep('sync');
  else if (S.step === 'sync') goStep('range');
  else if (S.step === 'range') goStep('export');
}

export function updateFlow() {
  const step = S.step;
  document.body.dataset.step = step;
  document.body.dataset.sub = S.sub;
  document.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
    b.classList.toggle('on', b.dataset.step === step);
    b.disabled = b.dataset.step !== 'pick' && !ready();
  });
  if (!S.p) return;
  const a = anchor();
  document.querySelectorAll<HTMLButtonElement>('[data-sub]').forEach((b) => {
    b.classList.toggle('on', b.dataset.sub === S.sub);
    const done = b.dataset.sub === 'video' ? a.video_ms != null : b.dataset.sub === 'song' ? a.audio_ms != null : false;
    b.classList.toggle('done', done);
  });
  const guideKey = step === 'sync' ? `flow.sync.${S.sub}` : `flow.${step}`;
  $('#guide').textContent = t(guideKey);
  $<HTMLInputElement>('#chkSnap').checked = S.snap;
  $('#markInfo').textContent =
    a.video_ms != null || a.audio_ms != null
      ? t('mark.info', { v: a.video_ms != null ? fmt(a.video_ms / 1000) : '—', a: a.audio_ms != null ? fmt(a.audio_ms / 1000) : '—' })
      : '';
  S.dirty = true;
}
