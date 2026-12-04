import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

describe('markdown rendering', () => {
  it('renders headings, emphasis, and fenced code', async () => {
    const html = await renderMarkdown(
      '# Title\n\n**bold**\n\n```js\nconst a = 1;\n```',
      '/repo/readme.md'
    );
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<code class="language-js">');
  });

  it('escapes raw HTML instead of injecting it', async () => {
    const html = await renderMarkdown('<script>alert(1)</script>', '/repo/readme.md');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('leaves remote image sources untouched', async () => {
    const html = await renderMarkdown('![x](https://x.dev/a.png)', '/repo/readme.md');
    expect(html).toContain('src="https://x.dev/a.png"');
  });
});
