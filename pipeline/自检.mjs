#!/usr/bin/env node
// 自检.mjs：检查这台电脑能不能出片——Node、ffmpeg（含 libx264/aac 编码器）、Chrome（可执行与 --version，--smoke 真启动 CDP）、
// whisper（可选）、各套风格要用的字体。几秒跑完。
// 用法：node 自检.mjs [--style 手绘笔记] [--strict-fonts] [--smoke] [--json]
//       --strict-fonts  把「按需下载字体没下载」也当成硬失败（默认只是警告：能渲染，字会退回苹方）
//       --smoke         额外用独立临时 profile 真启动一次无头 Chrome、走 CDP Browser.getVersion 再关掉
//       --json          stdout 只输出 { ok, errors, warnings, checks, ... } JSON，退出码反映硬失败
// 字体为什么要单独查：兰亭黑、圆体、手札体、翩翩体等是 macOS「按需下载」的字体，没下载时系统只带一部分字，
// Chrome 里一个词可能一半是这个字体、一半退回苹方。所以这里查的是完整字体文件在不在，不是只看字体名（也不保证每个字形都命中）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { findChrome, CHROME_HINT, launchChrome, killChrome, CDP } from './render.mjs';

const args = process.argv.slice(2);
const opts = { strictFonts: false, smoke: false, json: false, style: null };
let argErr = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--strict-fonts') opts.strictFonts = true;
  else if (a === '--smoke') opts.smoke = true;
  else if (a === '--json') opts.json = true;
  else if (a === '--style') { if (i + 1 >= args.length || !args[i + 1].trim() || args[i + 1].startsWith('-')) { argErr = '--style 后面缺有效风格名'; break; } opts.style = args[++i]; }
  else if (a === '-h' || a === '--help') { console.log('用法：node 自检.mjs [--style 风格] [--strict-fonts] [--smoke] [--json]'); process.exit(0); }
  else { argErr = `不认识的参数：${a}`; break; }
}
if (argErr) {
  if (opts.json) process.stdout.write(JSON.stringify({ ok: false, errors: [argErr], warnings: [], checks: [{ name: 'args', status: 'error', detail: argErr }] }) + '\n');
  else console.error(`✗ ${argErr}`);
  process.exit(1);
}

const errors = [], warnings = [], checks = [], lines = [];
const out = (s) => { lines.push(s); if (!opts.json) console.log(s); };
const ok = (name, m, detail = m) => { checks.push({ name, status: 'ok', detail }); out(`  ✓ ${m}`); };
const no = (name, m, hint) => {
  errors.push(hint ? `${m}：${hint.split('\n')[0]}` : m); checks.push({ name, status: 'error', detail: m, hint: hint || '' });
  out(`  ✗ ${m}${hint ? '\n      ' + hint.replace(/\n/g, '\n      ') : ''}`);
};
const may = (name, m, hint) => {
  warnings.push(hint ? `${m}：${hint.split('\n')[0]}` : m); checks.push({ name, status: 'warn', detail: m, hint: hint || '' });
  out(`  ! ${m}${hint ? '\n      ' + hint.replace(/\n/g, '\n      ') : ''}`);
};
const run = (cmd, a, timeout = 15000) => { try { return execFileSync(cmd, a, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { return null; } };

out(`系统：${os.type()} ${os.release()}（${os.arch()}）${process.platform !== 'darwin' ? '  —— 只在 macOS 上测过，字体检查只认 macOS 的字体位置' : ''}`);
out('\n【软件】');
const major = +process.versions.node.split('.')[0];
if (major >= 22 && typeof WebSocket !== 'undefined') ok('node', `Node ${process.version}`);
else no('node', `Node ${process.version}：要 22 以上（渲染用 Node 自带的 WebSocket）`, 'brew install node，或到 https://nodejs.org 下载安装包');

const ffv = run('ffmpeg', ['-version']);
if (ffv && run('ffprobe', ['-version'])) ok('ffmpeg', `ffmpeg ${ffv.split('\n')[0].split(' ')[2] || ''}（含 ffprobe）`);
else no('ffmpeg', '没有 ffmpeg / ffprobe（合成 mp4、截音频、静音检测都要用）', 'brew install ffmpeg（没有 Homebrew 先装 https://brew.sh ）');

const encOut = ffv ? run('ffmpeg', ['-hide_banner', '-encoders']) : null;
if (encOut !== null) {
  const names = new Set();
  for (const l of encOut.split('\n')) { const m = l.match(/^\s*[A-Z.]{6}\s+(\S+)/); if (m) names.add(m[1]); }
  const missing = [];
  if (!names.has('libx264')) missing.push('libx264（H.264 视频编码）');
  if (!names.has('aac')) missing.push('aac / AAC（音频编码）');
  if (missing.length) no('encoders', `ffmpeg 缺少编码器：${missing.join('、')}`, '换一个带 libx264 和 aac 的完整 ffmpeg（例如 brew install ffmpeg），或用 --no-audio 只出无声画面（缺 libx264 则无声也出不了）');
  else ok('encoders', 'ffmpeg 编码器齐全：libx264、aac');
} else if (ffv) no('encoders', '读不到 ffmpeg -encoders 输出，无法确认 libx264/aac');

const chrome = findChrome();
let chromeBasicOk = false;
if (!chrome) no('chrome', '没有找到 Chrome', CHROME_HINT);
else {
  let execOk = false, isFile = false;
  try { isFile = fs.statSync(chrome).isFile(); } catch {}
  try { if (isFile) { fs.accessSync(chrome, fs.constants.X_OK); execOk = true; } } catch {}
  if (!isFile || !execOk) no('chrome', `Chrome 路径不是可执行文件（没有执行权限或不是普通文件）：${chrome}`, '检查 CHROME_PATH 或 --chrome 是否指向 .app/Contents/MacOS/ 里的可执行程序');
  else {
    const ver = run(chrome, ['--version'], 10000);
    if (ver) { chromeBasicOk = true; ok('chrome', `Chrome：${chrome}（${ver.split('\n')[0]}）`); }
    else no('chrome', `Chrome 存在但 --version 10 秒内跑不通：${chrome}`, CHROME_HINT);
  }
}

// whisper：可选。有它能自动转写出字级时间；没有就走「稿子 + 静音检测」的后备（字幕.mjs --script）
const wcli = run('which', ['whisper-cli']) || run('which', ['whisper-cpp']);
const modelDirs = [process.env.WHISPER_MODEL && path.dirname(process.env.WHISPER_MODEL), path.join(os.homedir(), '.cache/whisper-cpp'), path.join(os.homedir(), '.cache/whisper'), '/opt/homebrew/share/whisper-cpp', '/usr/local/share/whisper-cpp'].filter(Boolean);
const models = modelDirs.flatMap((d) => { try { return fs.readdirSync(d).filter((f) => /^ggml-.*\.bin$/.test(f) && !/silero|for-tests/.test(f)).map((f) => path.join(d, f)); } catch { return []; } });
if (wcli && models.length) ok('whisper', `whisper-cli：${wcli}；模型 ${models.map((m) => path.basename(m)).join('、')}`);
else may('whisper', `没有 ${wcli ? 'whisper 模型' : 'whisper-cli'}（可选）`, '没有也能做：给稿子，用 字幕.mjs --no-whisper 按静音检测排时间（句子边界要对一遍）。\n想装：brew install whisper-cpp，再下载模型 ggml-large-v3-turbo.bin（约 1.6 GB）放到 ~/.cache/whisper-cpp/');

if (opts.smoke) {
  out('\n【Chrome 无头冒烟】');
  if (!chromeBasicOk) no('chrome-smoke', 'Chrome 基础检查没过，跳过 --smoke 启动');
  else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zijian-chrome-'));
    let ch = null, cdp = null, smokeErr = null, verInfo = null;
    try {
      ch = await launchChrome({ chrome }, tmp);
      cdp = new CDP(ch.ws);
      await cdp.open();
      verInfo = await cdp.send('Browser.getVersion', {}, undefined, 10000);
      if (!verInfo || !verInfo.product) smokeErr = new Error('Browser.getVersion 没返回 product');
    } catch (e) { smokeErr = e; }
    finally {
      if (cdp) cdp.close();
      await killChrome(ch ? ch.proc : null, ch ? ch.userDir : path.join(tmp, 'chrome-profile'));
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    if (smokeErr) no('chrome-smoke', `无头 Chrome 启动/CDP 冒烟失败：${smokeErr.message}`);
    else ok('chrome-smoke', `无头 Chrome CDP 冒烟通过：${verInfo.product}`);
  }
}

// ---------------- 字体 ----------------
const dirs = ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts')];
const files = new Set();
for (const d of dirs) { try { for (const f of fs.readdirSync(d)) files.add(f.toLowerCase()); } catch {} }
// 测试用：设 FONT_CHECK_SIMULATE_NEW_MAC=1 时不看按需下载的字体和用户字体，模拟一台新 Mac
const SIM = process.env.FONT_CHECK_SIMULATE_NEW_MAC === '1';
if (SIM) { files.clear(); for (const d of dirs.slice(0, 2)) { try { for (const f of fs.readdirSync(d)) files.add(f.toLowerCase()); } catch {} } }
for (const root of SIM ? [] : ['/System/Library/AssetsV2']) {
  let subs = []; try { subs = fs.readdirSync(root).filter((n) => /Font/.test(n)); } catch {}
  for (const s of subs) { let assets = []; try { assets = fs.readdirSync(path.join(root, s)); } catch {}
    for (const a of assets) { try { for (const f of fs.readdirSync(path.join(root, s, a, 'AssetData'))) files.add(f.toLowerCase()); } catch {} } }
}
const has = (re) => [...files].some((f) => re.test(f));
const F = {
  'PingFang SC': { kind: '系统', re: /^pingfang/ },
  'Songti SC': { kind: '系统', re: /^songti\.ttc$/ },
  'Times New Roman': { kind: '系统', re: /^times new roman/ },
  'Helvetica Neue': { kind: '系统', re: /^helveticaneue/ },
  'Avenir Next': { kind: '系统', re: /^avenir next/ },
  'Baskerville': { kind: '系统', re: /^baskerville/ },
  'Arial Rounded MT Bold': { kind: '系统', re: /^arial rounded/ },
  'DIN Condensed': { kind: '系统', re: /^din condensed/ },
  'Hoefler Text': { kind: '系统', re: /^hoefler text/ },
  'Lantinghei SC': { kind: '按需', re: /^lantinghei\.ttc$/, cn: '兰亭黑-简' },
  'Yuanti SC': { kind: '按需', re: /^yuanti\.ttc$/, cn: '圆体-简' },
  'Hannotate SC': { kind: '按需', re: /^hannotate\.ttc$/, cn: '手札体-简' },
  'HanziPen SC': { kind: '按需', re: /^hanzipen\.ttc$/, cn: '翩翩体-简' },
  'MiSans': { kind: '自装', re: /^misans/ },
  'Source Han Sans': { kind: '自装', re: /^(sourcehansans|source han sans|思源黑体)/ },
  'Source Han Serif': { kind: '自装', re: /^(sourcehanserif|source han serif|思源宋体)/ },
  'Montserrat': { kind: '自装', re: /^montserrat/ },
  'Bebas Neue': { kind: '自装', re: /^bebas/ },
};
const STYLE_FONTS = {
  扁平流程图: [['MiSans', '兰亭黑-简 Heavy（特粗）/ 苹方'], ['Lantinghei SC', '苹方（粗细轻一档）']],
  手绘笔记: [['Hannotate SC', '苹方（手写感没了）'], ['Yuanti SC', '苹方'], ['HanziPen SC', '苹方'], ['Arial Rounded MT Bold']],
  复古报刊: [['Songti SC'], ['Times New Roman'], ['Helvetica Neue']],
  复古剪纸: [['Source Han Sans', '兰亭黑-简 / 苹方'], ['Source Han Serif', '宋体-简'], ['Lantinghei SC', '苹方'], ['DIN Condensed'], ['Bebas Neue', 'DIN Condensed']],
  超现实拼贴: [['Source Han Serif', '宋体-简'], ['Montserrat', 'Avenir Next'], ['Hoefler Text'], ['HanziPen SC', '苹方'], ['Hannotate SC', '苹方']],
  立体卡通: [['Lantinghei SC', '苹方'], ['Yuanti SC', '苹方'], ['Helvetica Neue']],
  黑底科技: [['Source Han Serif', '宋体-简'], ['Songti SC'], ['Baskerville']],
};

out('\n【字体】（✓ 有完整字体；! 缺按需/自装字体或缺字退回替代，能渲但可能变字形；✗ 硬失败）');
const toDownload = new Set();
if (opts.style && !Object.keys(STYLE_FONTS).some((s) => s.includes(opts.style))) {
  no('fonts', `没有匹配「${opts.style}」的风格（可选：${Object.keys(STYLE_FONTS).join('、')}）`);
}
let fontMissingCount = 0;
for (const [style, list] of Object.entries(STYLE_FONTS)) {
  if (opts.style && !style.includes(opts.style)) continue;
  const parts = [], styleWarns = [], styleErrs = [];
  for (const [name, fb] of list) {
    const f = F[name], here = has(f.re);
    if (here) parts.push(`✓${name}`);
    else if (f.kind === '按需') {
      toDownload.add(`${f.cn}（${name}）`);
      fontMissingCount++;
      if (opts.strictFonts) { parts.push(`✗${name}`); styleErrs.push(`缺按需下载字体 ${f.cn}（${name}）`); }
      else { parts.push(`!${name}→${fb || '系统替代'}`); styleWarns.push(`缺按需下载字体 ${name}（字体册搜「${f.cn}」点下载；不下载会退到${fb || '系统替代'}）`); }
    } else if (f.kind === '自装') { parts.push(`!${name}→${fb}`); styleWarns.push(`缺自装字体 ${name}，退回 ${fb || '系统替代'}`); }
    else { parts.push(`✗${name}`); styleErrs.push(`系统字体 ${name} 不见了`); }
  }
  for (const m of styleErrs) errors.push(`${style}：${m}`);
  for (const m of styleWarns) warnings.push(`${style}：${m}`);
  checks.push({ name: `fonts:${style}`, status: styleErrs.length ? 'error' : styleWarns.length ? 'warn' : 'ok', detail: parts.join('  ') });
  out(`  ${styleErrs.length ? '✗' : styleWarns.length ? '!' : '✓'} ${style}：${parts.join('  ')}`);
}
if (toDownload.size) {
  out(`\n  可去下载的按需字体：${[...toDownload].join('、')}`);
  out('    做法：打开「字体册」（Font Book）→ 搜字体名（例如「兰亭黑」）→ 点「下载」；下完重跑本自检。');
  out('    不下载也能渲染（默认只记警告 !），但这些字会退回替代字体，或者一个词里一半是这个字体、一半是替代字体。');
}
if (fontMissingCount) checks.push({ name: 'fonts-summary', status: opts.strictFonts ? 'error' : 'warn', detail: `按需字体缺 ${fontMissingCount} 处，strictFonts=${opts.strictFonts}` });

const okAll = errors.length === 0;
out(`\n${okAll ? `必需的都齐了（0 处硬失败）` : `有 ${errors.length} 处要处理（✗）`}${warnings.length ? `，${warnings.length} 处警告（!）` : ''}。${okAll ? '下一步：渲自带的 Token 例子（见 SKILL.md「第一次用」）。' : ''}`);
if (opts.json) {
  process.stdout.write(JSON.stringify({ ok: okAll, errors, warnings, checks, toDownloadFonts: [...toDownload] }) + '\n');
}
process.exitCode = okAll ? 0 : 1;
