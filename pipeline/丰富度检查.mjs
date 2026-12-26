#!/usr/bin/env node
// 丰富度检查.mjs：看成片的画面变化够不够。只读 mp4，不出片；底部字幕带不算。
// 用法：node 丰富度检查.mjs <成片.mp4> [--every 2.5] [--outdir 目录] [--sub 170] [--json] [--strict]
// 出：<outdir>/丰富度_扫片.png（每 2.5 秒一格，5 列，从左到右、从上到下）+ 丰富度.txt，终端打印（--json 时 stdout 只出 JSON）：
//   相邻格变化：相邻两格画面差多少（每像素平均差，0–255）；低于 4 标「几乎没变」
//   在动的帧：和 0.1 秒前比有差别（> 0.3）的帧占比（定格一拍二也算动）；最长静止：连续多少秒画面没动
// 退出码：输入/参数/工具错误 1；质量判定默认不影响退出码（0），加 --strict 时「不过」或样本不足返回 2。
// 判定标准和依据见 knowledge/动效和画面变化.md 第二节、第七节。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const HELP = `用法：node 丰富度检查.mjs <成片.mp4> [选项]
  --every 秒      相邻格间隔秒数（默认 2.5，要大于 0）
  --sub 像素      底部字幕带高度（1080 高度下的像素，0–1079 整数，默认 170；这段不参与比较）
  --outdir 目录   输出目录（默认 mp4 旁边的 检查/）
  --json          stdout 只输出 JSON（指标算不出的字段为 null，附 status / sampling / pairCount）
  --strict        判定「不过」或样本不足时退出码为 2（默认退出 0）
  -h, --help      显示本帮助`;

const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };
const a = process.argv.slice(2), o = { every: 2.5, sub: 170 };
let rawEvery, rawSub;
for (let i = 0; i < a.length; i++) {
  const arg = a[i], val = () => { const nx = a[i + 1]; if (nx === undefined || nx === '' || nx.startsWith('-')) die(`参数 ${arg} 后面缺有效值（或把下一个选项当成了值）`); return a[++i]; };
  if (arg === '-h' || arg === '--help') { console.log(HELP); process.exit(0); }
  else if (arg === '--every') rawEvery = val();
  else if (arg === '--outdir') o.outdir = val();
  else if (arg === '--sub') rawSub = val();
  else if (arg === '--json') o.json = true;
  else if (arg === '--strict') o.strict = true;
  else if (arg.startsWith('-')) die(`不认识的参数：${arg}\n${HELP}`);
  else if (o.mp4) die(`只支持检查一个视频文件，多出了：${arg}`);
  else o.mp4 = arg;
}
if (rawEvery !== undefined) { o.every = Number(rawEvery); if (!Number.isFinite(o.every) || o.every <= 0) die(`--every 要是大于 0 的有限秒数，收到：${rawEvery}`); }
if (rawSub !== undefined) { o.sub = Number(rawSub); if (!Number.isInteger(o.sub) || o.sub < 0 || o.sub > 1079) die(`--sub 要是 0–1079 的整数，收到：${rawSub}`); }
if (!o.mp4) { console.error(HELP); process.exit(1); }
if (!fs.existsSync(o.mp4)) die(`找不到视频文件：${o.mp4}`);

const runFfmpeg = (args) => {
  const r = spawnSync('ffmpeg', args, { maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) die(`ffmpeg 运行失败：${r.error?.message || String(r.stderr || '').slice(-500)}`);
  return r.stdout;
};

const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', o.mp4], { encoding: 'utf8' }).trim());
const wh = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', o.mp4], { encoding: 'utf8' }).trim().split(',').map(Number);
const [vw, vh] = wh;
if (!Number.isFinite(dur) || dur <= 0 || !(vw > 0) || !(vh > 0)) die('ffprobe 读不到有效的视频流尺寸或时长（文件损坏或没有视频轨？）');
const keepH = Math.round(vh - o.sub * vh / 1080);
if (keepH < 1 || keepH > vh) die(`--sub ${o.sub} 在这个 ${vw}×${vh} 的视频里裁不出有效画面（剩余高度 ${keepH}），把 --sub 调小`);

const GW = 192, GH = Math.max(1, Math.round(GW * keepH / vw));
const MOVE = 0.3, FLAT = 4, RICH = 10;

// 一、逐帧灰度小图，算相邻帧差
const raw = runFfmpeg(['-v', 'error', '-i', o.mp4, '-vf', `crop=${vw}:${keepH}:0:0,scale=${GW}:${GH},format=gray`, '-f', 'rawvideo', '-']);
const FS = GW * GH, n = Math.floor(raw.length / FS);
if (!n) die('ffmpeg 没有解码出任何视频帧');
const fps = n / dur;
const fr = (i) => raw.subarray(i * FS, (i + 1) * FS);
const diff = (p, q) => { let s = 0; for (let k = 0; k < FS; k++) s += Math.abs(p[k] - q[k]); return s / FS; };
let moving = 0, run = 0, longest = 0, longestAt = 0;
const lag = Math.max(1, Math.round(fps / 10));
const hasMotionStats = n > lag;
for (let i = lag; i < n; i++) {
  if (diff(fr(i), fr(i - lag)) > MOVE) { moving++; run = 0; }
  else if (++run > longest) { longest = run; longestAt = (i - run) / fps; }
}
const movingPercent = hasMotionStats ? moving / (n - lag) * 100 : null;
const longestSec = hasMotionStats ? longest / fps : null;

// 二、采样：正常视频沿用原「t = k*every（t < dur-0.05）→ round(t*fps)」取帧，不额外塞末帧改变相邻差；
// 只在极密 --every 超过格子数上限时均匀抽稀；采样不足两格但视频至少有 2 帧时比较首尾两帧
const MAX_CELLS = 500;
let cellIdx = [];
for (let t = 0, k = 0; t < dur - 0.05 && k < 1000000; t += o.every, k++) cellIdx.push(Math.min(n - 1, Math.max(0, Math.round(t * fps))));
if (cellIdx.length > MAX_CELLS) {
  const picked = [];
  for (let j = 0; j < MAX_CELLS; j++) picked.push(cellIdx[Math.round(j * (cellIdx.length - 1) / (MAX_CELLS - 1))]);
  cellIdx = picked;
}
cellIdx = cellIdx.filter((v, i) => i === 0 || v !== cellIdx[i - 1]);   // 去掉重复帧号，避免同一帧自比出假「几乎没变」
if (n === 1) cellIdx = [0];
else if (cellIdx.length < 2) cellIdx = [0, n - 1];
const cellTimes = cellIdx.map((i) => +(i / fps).toFixed(3));
const ds = [];
for (let k = 1; k < cellIdx.length; k++) ds.push(diff(fr(cellIdx[k]), fr(cellIdx[k - 1])));
const sampling = cellIdx.length < 2 ? 'single' : (o.every > dur ? 'first-last' : 'interval');
const insufficient = ds.length === 0;
const flat = ds.filter((d) => d < FLAT).length;
const avg = insufficient ? null : ds.reduce((s, x) => s + x, 0) / ds.length;
const restAvg = ds.length > 2 ? ds.slice(1).reduce((s, x) => s + x, 0) / (ds.length - 1) : null;
const ok = !insufficient && flat === 0 && avg >= RICH;
const status = insufficient ? 'insufficient' : (ok ? 'pass' : 'fail');

const outdir = path.resolve(o.outdir || path.join(path.dirname(o.mp4), '检查'));
fs.mkdirSync(outdir, { recursive: true });
const lines = [];
const pr = (s) => { lines.push(s); if (!o.json) console.log(s); };
pr(`丰富度检查：${path.basename(o.mp4)}，${dur.toFixed(2)} 秒，${n} 帧，每 ${o.every} 秒一格；底部 ${o.sub} 像素字幕带不算`);
for (let k = 1; k < cellIdx.length; k++) {
  const d = ds[k - 1];
  pr(`  第 ${k} → ${k + 1} 格（${cellTimes[k - 1].toFixed(2)} → ${cellTimes[k].toFixed(2)} 秒）：${d.toFixed(1)}${d < FLAT ? '  ← 几乎没变' : ''}`);
}
if (insufficient) pr('相邻格变化：样本不足（只有 1 帧，无法比较相邻格）');
else pr(`相邻格变化：平均 ${avg.toFixed(1)}；几乎没变 ${flat} / ${ds.length} 对${sampling === 'first-last' ? '（视频短于 --every，比较的是首尾两帧）' : ''}`);
if (restAvg !== null) pr(`去掉第 1 对（开场）的平均：${restAvg.toFixed(1)}${restAvg < RICH && avg >= RICH ? '  ← 过线主要靠开场，后面变化偏少' : ''}`);
pr(movingPercent === null
  ? '在动的帧：样本不足（帧数太少，无法按 0.1 秒间隔比较）'
  : `在动的帧：${movingPercent.toFixed(0)}%；最长静止：${longestSec.toFixed(2)} 秒（从 ${longestAt.toFixed(2)} 秒起）`);
if (insufficient) pr('判定：样本不足（insufficient），不下丰富度结论');
else pr(ok ? `判定：过（每格都有新变化，平均 ≥ ${RICH}）` : `判定：不过——看标「几乎没变」的格，按知识文件第一、二节补变化（平均要 ≥ ${RICH}）`);
if (longestSec !== null && longestSec > 2) pr('提醒：静止超过 2 秒——加次要动作（飘动、闪烁、粒子、慢推），见知识文件第一节');

// 三、拼图：直接按采样帧号抽帧再 tile，保证单帧或极短视频也至少产出 1 张可读拼图
const cols = 5, rows = Math.max(1, Math.ceil(cellIdx.length / cols));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fchk-'));
const png = path.join(outdir, '丰富度_扫片.png');
try {
  if (cellIdx.length === 1) {
    runFfmpeg(['-v', 'error', '-y', '-i', o.mp4, '-vf', `select=eq(n\\,${cellIdx[0]}),scale=384:-1`, '-fps_mode', 'passthrough', '-frames:v', '1', path.join(tmp, 'c_0001.png')]);
  } else {
    const sel = cellIdx.map((i) => `eq(n\\,${i})`).join('+');
    runFfmpeg(['-v', 'error', '-y', '-i', o.mp4, '-vf', `select=${sel},scale=384:-1`, '-fps_mode', 'passthrough', path.join(tmp, 'c_%04d.png')]);
  }
  const cnt = fs.readdirSync(tmp).filter((f) => /^c_\d+\.png$/.test(f)).length;
  if (!cnt) throw new Error('抽帧失败，没有拿到拼图小图');
  const tRows = Math.max(1, Math.ceil(cnt / cols));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-start_number', '1', '-i', path.join(tmp, 'c_%04d.png'),
    '-vf', `tile=${cols}x${tRows}:padding=6:color=white`, '-frames:v', '1', '-update', '1', png]);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
fs.writeFileSync(path.join(outdir, '丰富度.txt'), lines.join('\n') + '\n');
if (o.json) {
  process.stdout.write(JSON.stringify({
    file: path.resolve(o.mp4), duration: dur, frames: n, fps, every: o.every, sub: o.sub,
    status, ok, sampling, cellCount: cellIdx.length, pairCount: ds.length,
    avgDiff: avg, restAvgDiff: restAvg, flatPairs: flat, moveThreshold: FLAT,
    movingPercent, longestStaticSec: longestSec, longestStaticAt: hasMotionStats ? longestAt : null,
    sheet: png, text: path.join(outdir, '丰富度.txt'), lines,
  }) + '\n');
} else {
  console.log(`拼图：${png}（${cols} 列，从左到右、从上到下，共 ${cellIdx.length} 格${cellIdx.length ? `，第 1 格约 ${cellTimes[0].toFixed(2)} 秒` : ''}）`);
}
process.exitCode = o.strict && status !== 'pass' ? 2 : 0;
