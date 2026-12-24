// Проверка автономного SVG-комплекта встроенных условных знаков.
// Запуск из корня репозитория: node tools/tests/svg_symbols_test.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const manifestPath = path.join(root, 'app/js/builtin_symbols.js');
const manifest = fs.readFileSync(manifestPath, 'utf8');
const entries = [...manifest.matchAll(/\bsrc:\s*'([^']+)'/g)].map(m => m[1]);
const errors = [];

if (entries.length !== 11) errors.push(`Ожидалось 11 знаков, найдено ${entries.length}`);

for (const src of entries) {
  const pngRel = src.replace(/\.svg$/i, '.png');
  const svgRel = src.replace(/\.png$/i, '.svg');
  const pngPath = path.join(root, 'app', pngRel);
  const svgPath = path.join(root, 'app', svgRel);
  if (!/\.svg$/i.test(src)) errors.push(`${src}: манифест должен ссылаться на SVG`);
  if (!fs.existsSync(pngPath)) {
    errors.push(`${pngRel}: отсутствует исходный PNG`);
    continue;
  }
  if (!fs.existsSync(svgPath)) {
    errors.push(`${svgRel}: отсутствует SVG`);
    continue;
  }

  const png = fs.readFileSync(pngPath);
  if (png.toString('ascii', 1, 4) !== 'PNG') {
    errors.push(`${pngRel}: неверная PNG-сигнатура`);
    continue;
  }
  const expectedWidth = png.readUInt32BE(16);
  const expectedHeight = png.readUInt32BE(20);
  const svg = fs.readFileSync(svgPath, 'utf8');
  const rootTag = svg.match(/<svg\b[^>]*>/i)?.[0] || '';
  const number = (name) => {
    const match = rootTag.match(new RegExp(`\\b${name}=["']([0-9.]+)["']`, 'i'));
    return match ? Number(match[1]) : NaN;
  };
  const width = number('width');
  const height = number('height');
  const viewBox = rootTag.match(/\bviewBox=["']\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*["']/i);
  if (width !== expectedWidth || height !== expectedHeight)
    errors.push(`${svgRel}: width/height ${width}×${height}, ожидалось ${expectedWidth}×${expectedHeight}`);
  if (!viewBox || Number(viewBox[1]) !== expectedWidth || Number(viewBox[2]) !== expectedHeight)
    errors.push(`${svgRel}: viewBox должен быть 0 0 ${expectedWidth} ${expectedHeight}`);
  if (/<(?:image|text|filter)\b/i.test(svg))
    errors.push(`${svgRel}: запрещены image, text и filter`);
  if (/(?:href|src)\s*=\s*["'](?:https?:|data:|\/\/)/i.test(svg))
    errors.push(`${svgRel}: обнаружена внешняя или растровая ссылка`);
  if (/<rect\b[^>]*(?:width=["'](?:100%|384|388|404|1480|484|748|776|264|872|932)["'])[^>]*\/?>/i.test(svg) &&
      /<rect\b[^>]*(?:fill=["'](?:white|#fff|#ffffff)["'])[^>]*\/?>/i.test(svg))
    errors.push(`${svgRel}: возможен непрозрачный белый фон`);
}

if (errors.length) {
  console.error(`ПРОВАЛ: ${errors.length} ошибок SVG-комплекта`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}
console.log(`OK: ${entries.length}/11 встроенных SVG соответствуют PNG и не содержат внешних ресурсов.`);
