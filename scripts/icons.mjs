// Render the original Argus chevrons from their geometry. Keep the adaptive
// foreground in Android's central safe area and the iOS artwork fully opaque.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const size = 1024;
const ink = 18,
  outer = 255,
  inner = 168;
const clamp = (v) => Math.max(0, Math.min(1, v));

function strokeDistance(x, y, dx, dy) {
  const t = clamp((x * dx + y * dy) / (dx * dx + dy * dy));
  return Math.hypot(x - t * dx, y - t * dy);
}

function number(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(name, data) {
  const bytes = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([number(data.length), bytes, number(crc32(bytes))]);
}

function icon(name, scale, alpha) {
  const stride = 1 + size * (alpha ? 4 : 3);
  const scan = Buffer.alloc(size * stride);
  for (let i = 0; i < size; i++) {
    const y = ((i + 0.5) / size - 0.5) / scale;
    let offset = i * stride + 1;
    for (let j = 0; j < size; j++) {
      const x = Math.abs((j + 0.5) / size - 0.5) / scale;
      const a = clamp((0.047 - strokeDistance(x, y + 0.286, 0.301, 0.516)) * size * scale + 0.5);
      const b = clamp(
        (0.035 -
          Math.min(
            strokeDistance(x, y + 0.01, 0.135, 0.232),
            strokeDistance(x, y - 0.222, 0.135, 0),
          )) *
          size *
          scale +
          0.5,
      );
      const gray = alpha
        ? a > 0
          ? outer
          : b > 0
            ? inner
            : 0
        : Math.round(ink + (outer - ink) * a + (inner - ink) * b);
      scan[offset++] = gray;
      scan[offset++] = gray;
      scan[offset++] = gray;
      if (alpha) scan[offset++] = Math.round((a + b) * 255);
    }
  }
  const header = Buffer.concat([
    number(size),
    number(size),
    Buffer.from([8, alpha ? 6 : 2, 0, 0, 0]),
  ]);
  writeFileSync(
    new URL('../assets/' + name + '.png', import.meta.url),
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(scan, { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
icon('icon', 1, false);
icon('adaptive', 0.68, true);
