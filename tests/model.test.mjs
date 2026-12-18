import {webTarget} from '../src/web.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { panelCount, canvasSize, coverCrop, mediaKind, timecode, preferences, defaults,
  nextIndex, isAuxiliary } from '../src/model.js';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

test('portrait and landscape breakpoints', () => {
  const count = (width, mode = 'auto') => panelCount(mode, width, 600, 9, 16);
  assert.equal(count(759), 1);
  assert.equal(count(760), 2);
  assert.equal(count(1099), 2);
  assert.equal(count(1100), 3);
  assert.equal(count(669, 'triple'), 1);
  assert.equal(count(1900, 'contain'), 1);
  assert.equal(panelCount('auto', 1600, 900, 1600, 900), 1);
  assert.equal(panelCount('auto', 1200, 1600, 300, 600), 1);
});

test('single decode canvas stays inside budget and uses centered crop', () => {
  assert.deepEqual(canvasSize(3840, 2160, 2), [1920, 1080]);
  assert.deepEqual(canvasSize(800, 500, 1), [800, 500]);
  assert.deepEqual(coverCrop(1920, 1080, 400, 720), [660, 0, 600, 1080]);
  assert.deepEqual(coverCrop(600, 1080, 1, 1), [0, 240, 600, 600]);
});

test('preferences normalize malformed values and preserve explicit audio settings', () => {
  assert.deepEqual(preferences(null), defaults);
  assert.equal(preferences({muted:true}).muted,true);
  assert.equal(preferences({browse:true}).browse,true);
  assert.equal(preferences({browse:'yes'}).browse,false);
  assert.equal(preferences({interval:1800}).groupInterval,1800);
  assert.equal(preferences({interval:0,groupInterval:60}).groupInterval,60);
  assert.equal(preferences({groupInterval:-1}).groupInterval,30);
  assert.deepEqual(preferences({ layout: '__proto__', interval: -1, speed: 15, volume: NaN, muted: false }), defaults);
  assert.equal(preferences({shade: 500, blur: -2}).shade, 95);
  assert.equal(preferences({shade: 500, blur: -2}).blur, 0);
});

test('file filters reject unsupported, empty and disguised markup', () => {
  const file = (name, type = '', size = 10) => mediaKind({ name, type, size });
  assert.equal(file('X.MP4'), 'video');
  assert.equal(file('x','image/gif'), 'image');
  assert.equal(file('text.mp4','text/html'), null);
  assert.equal(file('x.svg','image/svg+xml'), null);
  assert.equal(file('x.png','image/png',0), null);
});

test('playlist wraps, shuffle never repeats the current file', () => {
  assert.equal(nextIndex(0, 3, -1), 2);
  assert.equal(nextIndex(2, 3, 1), 0);
  for (const n of [0, 0.1, 0.5, 0.999]) assert.notEqual(nextIndex(2, 5, 1, true, () => n), 2);
  assert.equal(timecode(3665), '1:01:05');
  assert.equal(timecode(NaN), '00:00');
});

test('pet windows remain untouched', () => {
  assert.ok(isAuxiliary('app://-/index.html?initialRoute=%2Favatar-overlay'));
  assert.ok(isAuxiliary('app://-/avatar-overlay-composition-surface.html'));
  assert.ok(!isAuxiliary('app://-/index.html'));
});

test('portable Windows archive is self-contained', { skip: process.platform !== 'win32' }, async () => {
  const zip = unzipSync(await readFile('dist/codex-aurora-win-x64.zip'));
  const readme = await readFile('README.md', 'utf8');
  const screenshots = [...readme.matchAll(/!\[[^\]]*\]\((docs\/screenshots\/[\w.-]+)\)/g)].map(m => m[1]);
  assert.deepEqual(Object.keys(zip).sort(), ['Codex Aurora.exe', 'LICENSE', 'README.md', ...screenshots].sort());
  const { version } = JSON.parse(await readFile('package.json','utf8'));
  const exe = await readFile('dist/v' + version + '/Codex Aurora.exe');
  assert.deepEqual(Buffer.from(zip['Codex Aurora.exe']), exe);
  assert.ok(exe.includes(await readFile('dist/Aurora.js')));
});

test('v054 only direct media can play in the window, including when old embed preferences exist',()=>{
  for (const src of ['https://youtu.be/abc12345678','https://www.youtube.com/watch?v=abc12345678',
    'https://www.youtube.com/embed/abc12345678','https://player.vimeo.com/video/123','https://vimeo.com/123',
    'https://youtube.com.example.org/embed/abc12345678','https://example.org/watch?clip=test.mp4']) {
    assert.deepEqual(webTarget(src),{kind:'external',src});
  }
  assert.equal('smartEmbed' in preferences({smartEmbed:true}),false);
  assert.equal(webTarget('https://example.org/wall.PNG#preview').kind,'image');
  assert.equal(webTarget('https://example.org/movie.mp4?foo').kind,'video');
  assert.equal(webTarget('file:///movie.mp4'),null);
  assert.equal(webTarget('javascript:void(0)'),null);
  assert.equal(mediaKind({name:'sample.mkv',size:99,type:'video/x-matroska'}),'video');
  assert.equal(mediaKind({name:'sample.mov',size:99,type:'video/quicktime'}),'video');
});
