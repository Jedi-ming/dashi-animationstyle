#!/usr/bin/env node
// 新建作品.mjs：建一个作品目录（一段口播 + 一套风格 = 一个作品），后面的转写、分镜、页面、渲染都在这个目录里做。
//
// 用法：
//   node 新建作品.mjs <作品目录> --style 手绘笔记 --example token     用自带的 Token 例子（第一次用：确认电脑能出片）
//   node 新建作品.mjs <作品目录> --style 手绘笔记 --audio 我的口播.m4a [--script 稿子.txt]   自己的口播
//   node 新建作品.mjs --list                                            列出有哪些风格
// 作品目录里会有：作品.json（配置）、口播.wav、index.html（从风格文件夹复制来的页面）、动效部件.js（v1.2，转场和次要动作）；Token 例子还有字幕、分镜、timeline.js。
// 作品目录已经存在时只补缺的文件，不覆盖已有的（要覆盖页面加 --force）。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.dirname(HERE);
const STYLES = path.join(SKILL, 'styles');
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };
const styleNames = () => fs.readdirSync(STYLES).filter((n) => fs.existsSync(path.join(STYLES, n, '示例_Token.html')));

const args = process.argv.slice(2);
const o = { _: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = () => args[++i] ?? die(`参数 ${a} 后面缺值`);
  if (a === '--style') o.style = v();
  else if (a === '--example') o.example = v();
  else if (a === '--audio') o.audio = v();
  else if (a === '--script') o.script = v();
  else if (a === '--force') o.force = true;
  else if (a === '--list') o.list = true;
  else if (a === '-h' || a === '--help') o.help = true;
  else if (a.startsWith('-')) die(`不认识的参数：${a}`);
  else o._.push(a);
}
if (o.list) {
  // 每套两行：看起来什么样（风格卡第一段的第一句）、适合讲什么（「适合」那句，到分号为止）；整句打印，不截半句
  for (const n of styleNames()) {
    const card = path.join(STYLES, n, '风格卡.md');
    const md = fs.existsSync(card) ? fs.readFileSync(card, 'utf8') : '';
    const para = md.split('\n').find((l) => l.trim() && !l.startsWith('#')) || '';
    const sents = para.split('。').map((x) => x.trim()).filter(Boolean);
    const look = sents[0] ? sents[0] + '。' : '';
    const fit = (sents.find((x) => x.startsWith('适合')) || '').split('；')[0];
    const grade = (md.match(/\*\*分级：([AB])\*\*/) || [])[1];
    const tpl = fs.existsSync(path.join(STYLES, n, '模板.html')) ? '' : '（没有 模板.html）';
    console.log(`  ${n.padEnd(6, '　')}  ${grade ? grade + ' 级' : ''}${tpl}  ${look}`);
    if (fit) console.log(`  ${''.padEnd(6, '　')}        ${fit}。`);
  }
  console.log('\nA 级：底座直接用，换内容只写场景；B 级：版式和 Token 的比喻绑在一起，要先重排版式或想新比喻（多花 15–20 分钟）。每套的样子看 styles/<风格>/静帧/ 里的 3 张图。');
  process.exit(0);
}
if (o.help || !o._.length || !o.style) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(3, 9).join('\n'));
  process.exit(o.help ? 0 : 1);
}

// 风格：接受「手绘笔记」「S22」「手绘」这种写法
const names = styleNames();
const style = names.find((n) => n === o.style) || names.find((n) => n.includes(o.style)) ||
  names.find((n) => (fs.readFileSync(path.join(STYLES, n, '示例_Token.html'), 'utf8').slice(0, 600)).includes(o.style));
if (!style) die(`没有「${o.style}」这套风格。现有：${names.join('、')}`);
const sdir = path.join(STYLES, style);

const dir = path.resolve(o._[0]);
if (dir.startsWith(SKILL + path.sep)) die('作品目录不要放在 skill 文件夹里面，放到用户自己的项目或桌面上');
fs.mkdirSync(dir, { recursive: true });
const cfgPath = path.join(dir, '作品.json');
const cfgExists = fs.existsSync(cfgPath);
let oldCfg = null, cfgCorrupt = false;
if (cfgExists) {
  try { const p = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); if (p && typeof p === 'object' && !Array.isArray(p)) oldCfg = p; else cfgCorrupt = true; }
  catch (e) { cfgCorrupt = true; console.log(`  ! 已有 作品.json 解析失败（${e.message}）`); }
}
const cfgNoStyle = cfgExists && !cfgCorrupt && (!oldCfg || typeof oldCfg.style !== 'string' || !oldCfg.style.trim());
const styleConflict = !!(oldCfg && oldCfg.style && oldCfg.style !== style);
const keepExistingMain = !o.force && (styleConflict || cfgCorrupt || cfgNoStyle);
if (cfgNoStyle) console.log(o.force ? '  ! 已有 作品.json 缺 style 字段：--force 重写为本次风格' : '  ! 已有 作品.json 缺少可识别的 style 字段：未加 --force，不按本次风格补页或改配置（如需重建请加 --force）');
if (styleConflict) {
  if (keepExistingMain) console.log(`  ! 风格冲突：目录里 作品.json 的风格是「${oldCfg.style}」，本次参数是「${style}」。未加 --force，保留原有 作品.json 和 index.html（要切换风格请加 --force）`);
  else console.log(`  ! 风格冲突：目录原风格「${oldCfg.style}」→ 本次 --force 切换为「${style}」`);
}
if (cfgCorrupt) {
  if (keepExistingMain) console.log('  ! 作品.json 无法解析：未加 --force，不补页、不改配置、不重建时间线；请修好 作品.json 或加 --force 重写配置与页面');
  else console.log('  ! 作品.json 无法解析：本次 --force 将重写 作品.json 和 index.html');
}

// 返回 created / overwritten / kept，结尾按真实落盘结果汇报，不再把「保留已有」说成「已切换」
const put = (src, name, force = false) => {
  const dst = path.join(dir, name);
  const existed = fs.existsSync(dst);
  if (existed && !force) { console.log(`  · 已有 ${name}，保留不覆盖`); return 'kept'; }
  fs.copyFileSync(src, dst); fs.chmodSync(dst, 0o644); console.log(existed ? `  ✓ ${name}（已覆盖）` : `  ✓ ${name}`);
  return existed ? 'overwritten' : 'created';
};

const cfg = { style, audio: '口播.wav', subtitles: '字幕.json', storyboard: '分镜.json', timeline: 'timeline.js', page: 'index.html', output: `${path.basename(dir)}.mp4` };
const fast = /立体卡通|超现实拼贴|复古剪纸|黑底科技/.test(style);   // 满屏颗粒的几套，PNG 截图慢，默认用 jpeg 截图
if (fast) cfg.format = 'jpeg';
const keptExample = [];

if (o.example) {
  const ex = path.join(SKILL, 'examples', o.example);
  if (!fs.existsSync(ex)) die(`没有这个例子：${o.example}（有：${fs.readdirSync(path.join(SKILL, 'examples')).join('、')}）`);
  for (const f of ['口播.wav', '字幕.json', '字幕.srt', '分镜.json', '分镜.md', '稿子.txt']) {
    if (fs.existsSync(path.join(ex, f)) && put(path.join(ex, f), f) === 'kept') keptExample.push(f);
  }
  if (!keepExistingMain) put(path.join(sdir, '示例_Token.html'), 'index.html', o.force);
  else if (!fs.existsSync(path.join(dir, 'index.html')) && !cfgCorrupt && oldCfg?.style) fillMissingPage(oldCfg.style);
} else {
  if (o.audio) {
    const src = path.resolve(o.audio);
    if (!fs.existsSync(src)) die(`找不到口播文件：${src}`);
    const dst = path.join(dir, '口播.wav');
    if (fs.existsSync(dst) && !o.force) console.log('  · 已有 口播.wav，保留不覆盖');
    else {
      // 统一转成 44.1 kHz 立体声 16 位 wav（wav、m4a、mp3、mov 都行）
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', dst]);
      const d = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', dst], { encoding: 'utf8' }).trim();
      console.log(`  ✓ 口播.wav（${d.toFixed(2)} 秒）${d > 65 ? '  注意：超过 60 秒，建议分段做' : ''}`);
    }
  }
  if (o.script) put(path.resolve(o.script), '稿子.txt');
  if (!keepExistingMain) {
    const tpl = fs.existsSync(path.join(sdir, '模板.html')) ? '模板.html' : '示例_Token.html';
    put(path.join(sdir, tpl), 'index.html', o.force);
    if (tpl === '示例_Token.html') console.log('  这套还没有通用模板：index.html 是 Token 例子的页面，按 风格卡.md「换内容时怎么改」保留底座、重写场景');
  } else if (!fs.existsSync(path.join(dir, 'index.html')) && !cfgCorrupt && oldCfg?.style) fillMissingPage(oldCfg.style);
}
put(path.join(HERE, '动效部件.js'), '动效部件.js');   // v1.2：转场和次要动作的共用部件，模板里的 fxBefore / fxAfter 调它
if (!cfgExists || (o.force && !keepExistingMain)) {
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  console.log(`  ✓ 作品.json ${cfgExists ? '（已按本次参数更新）' : '已写入'}`);
} else {
  console.log(`  · 已有 作品.json，保留不覆盖${cfgCorrupt ? '（注意：原文件当前无法解析）' : ''}`);
}

let diskCfg = null, diskCorrupt = false;
if (fs.existsSync(cfgPath)) {
  try { const p = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); if (p && typeof p === 'object' && !Array.isArray(p)) diskCfg = p; else diskCorrupt = true; } catch { diskCorrupt = true; }
}
if (diskCorrupt || !diskCfg) {
  if (keptExample.length) console.log(`  ! 目录里已有示例配套文件：${keptExample.join('、')}`);
  console.log(`\n作品目录：${dir}\n作品.json 状态：无法解析（磁盘配置未读取成功，不报告假设的风格）\n请先修好 ${cfgPath}，或确认后用 --force 重建`);
  process.exit(1);
}
const actualStyle = diskCfg.style || '（未写 style 字段）';
const subPath = path.resolve(dir, diskCfg.subtitles || '字幕.json'), sbPath = path.resolve(dir, diskCfg.storyboard || '分镜.json');
if (fs.existsSync(subPath) && fs.existsSync(sbPath)) {
  console.log(`  ↻ 按磁盘上的 ${path.basename(subPath)} 和 ${path.basename(sbPath)} 生成/重建 ${diskCfg.timeline || 'timeline.js'}`);
  execFileSync(process.execPath, [path.join(HERE, '生成timeline.mjs'), dir], { stdio: 'inherit' });
} else {
  console.log(`  · 还没生成 timeline.js：缺 ${fs.existsSync(subPath) ? '' : path.basename(subPath) + ' '}${fs.existsSync(sbPath) ? '' : path.basename(sbPath)}`.trimEnd());
}
if (keptExample.length) console.log(`  ! 复用了目录里已有的示例配套文件：${keptExample.join('、')}（--force 也不覆盖示例音频/字幕/分镜/稿子，避免误毁已改内容；想做全新例子请换目录）`);
const cardStyleDir = path.join(STYLES, actualStyle);
console.log(`\n作品目录：${dir}\n作品.json 实际风格：${actualStyle}（截图 ${diskCfg.format || 'png'}）${keepExistingMain && styleConflict ? `，本次未切换为 ${style}` : ''}\n风格卡：${fs.existsSync(cardStyleDir) ? path.join(cardStyleDir, '风格卡.md') : '按作品.json 实际风格查 styles/<风格>/风格卡.md（当前配置未标明可识别的风格文件夹）'}`);
console.log(o.example
  ? `下一步：node "${path.join(HERE, 'render.mjs')}" "${path.join(dir, 'index.html')}"`
  : '下一步：转写出 字幕.json → 写 分镜.json → node 生成timeline.mjs <作品目录> → 照风格卡改 index.html（见 SKILL.md 用法一）');

// 风格冲突但目录里缺 index.html 时，按目录原配置的风格补页面；风格无法识别就不补
function fillMissingPage(cfgStyle) {
  const stDir = path.join(STYLES, cfgStyle || '');
  const tpl = cfgStyle && fs.existsSync(stDir) ? (fs.existsSync(path.join(stDir, '模板.html')) ? '模板.html' : (fs.existsSync(path.join(stDir, '示例_Token.html')) ? '示例_Token.html' : null)) : null;
  if (tpl) { console.log(`  目录里缺 index.html，按原配置风格「${cfgStyle}」补齐`); put(path.join(stDir, tpl), 'index.html', false); }
  else console.log(`  ! 目录里缺 index.html，且原配置风格「${cfgStyle || '未知'}」无法识别模板，未自动补页`);
}
