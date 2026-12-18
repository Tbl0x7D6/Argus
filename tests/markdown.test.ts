import assert from 'node:assert/strict';
import test from 'node:test';
import { mathMarkdown } from '../src/core/markdown';

test('complete TeX pairs render next to CJK, across lines and after a partial stream', () => {
  const tex = String.raw;
  assert.equal(mathMarkdown(tex`代入\(x_i^2\)得到$\alpha$。`), tex`代入 $x_i^2$ 得到 $\alpha$。`);
  assert.equal(mathMarkdown('结果\\[\n\\frac{1}{2}\n\\]如下'), '结果\n\n$$\\frac{1}{2}$$\n\n如下');
  assert.equal(mathMarkdown('$$\nx+y=z\n$$'), '$$x+y=z$$');
  const partial = tex`\(\sqrt{x}`;
  assert.equal(mathMarkdown(partial), partial);
  assert.equal(mathMarkdown(partial + '\\)'), tex`$\sqrt{x}$`);
  assert.equal(mathMarkdown('See $a$ and $b$.'), 'See $a$ and $b$.');
});

test('code, literal delimiters, prices and link destinations survive math normalization', () => {
  for (const raw of [
    '`\\(raw\\)` and ``$x$``',
    '```tex\n\\[ x \\]\n```',
    '~~~\n\\(unfinished code\\)',
    '    \\[code\\]',
    '\\\\(literal\\\\) or \\$5',
    '$12 to $18 and $2.50',
    '[link](https://example.org/$path$)',
    'cost $10 and $20, then $x^2$',
  ])
    assert.equal(mathMarkdown(raw), raw);
});
