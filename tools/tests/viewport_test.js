// Проверка камеры без браузера. Запуск из корня: node tools/tests/viewport_test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const Viewport = vm.runInNewContext(fs.readFileSync('app/js/viewport.js', 'utf8') +
  '\nViewport', { window: { devicePixelRatio: 2 } });
const canvas = { clientWidth: 1320, clientHeight: 920 };
const vp = new Viewport(canvas);
vp.fit(2400, 1600);

function checkFit(fit, factor = 1) {
  assert.equal(vp.minScale, fit * 0.9);
  const scale = fit * factor;
  assert.equal(vp.scale, scale);
  assert.equal(vp.tx, (canvas.clientWidth - 2400 * scale) / 2);
  assert.equal(vp.ty, (canvas.clientHeight - 1600 * scale) / 2);
}

checkFit(0.5);
vp.zoomAt(100, 700, 4);
assert.equal(vp.screenToImage(100, 700).x, 80);
vp.panBy(-250, 140);
for (let i = 0; i < 100; i++) vp.zoomAt(1250, 30, 0.8);
checkFit(0.5, 0.9);

canvas.clientWidth = 720;
vp.resize();
checkFit(0.25, 0.9);
vp.fit(2400, 1600);
checkFit(0.25);
vp.zoomAt(400, 200, 4);
const center = vp.screenToImage(vp.w / 2, vp.h / 2);
canvas.clientWidth = 1320;
vp.resize();
assert.equal(vp.scale, 1);
assert.deepEqual(vp.screenToImage(vp.w / 2, vp.h / 2), center);
canvas.clientWidth = 4920;
canvas.clientHeight = 3320;
vp.resize();
checkFit(2, 0.9);
vp.zoom100();
checkFit(2, 0.9);
canvas.clientHeight = 100;
vp.resize();
checkFit(50 / 1600, 0.9);
console.log('✓ Предел отдаления, центр листа и изменение размеров окна');
