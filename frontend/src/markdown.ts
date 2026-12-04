import MarkdownIt from 'markdown-it';
import { loadAssetUrl, resolveLocalMediaPath } from './media';

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false
});

export async function renderMarkdown(text: string, path: string): Promise<string> {
  const tokens = md.parse(text, {});
  const sources = new Set<string>();

  for (const token of tokens) {
    for (const child of token.children ?? []) {
      if (child.type !== 'image') continue;
      const source = child.attrGet('src');
      if (typeof source !== 'string' || !source) continue;
      const local = resolveLocalMediaPath(path, source);
      if (local) sources.add(local);
    }
  }

  const urls = new Map<string, string>();
  await Promise.all([...sources].map(async (local) => {
    const url = await loadAssetUrl(local).catch(() => null);
    if (url) urls.set(local, url);
  }));

  for (const token of tokens) {
    for (const child of token.children ?? []) {
      if (child.type !== 'image') continue;
      const source = child.attrGet('src');
      if (typeof source !== 'string' || !source) continue;
      const local = resolveLocalMediaPath(path, source);
      const url = local ? urls.get(local) : null;
      if (url) child.attrSet('src', url);
    }
  }

  return md.renderer.render(tokens, md.options, {});
}
