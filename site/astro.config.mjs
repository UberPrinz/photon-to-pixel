import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import { unified } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

const rawBase = process.env.PTP_BASE ?? '/';
const normalizedBase = rawBase.startsWith('/') ? rawBase : `/${rawBase}`;
const base = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;

export default defineConfig({
  base,
  output: 'static',
  outDir: process.env.PTP_OUT_DIR ?? '../dist',
  trailingSlash: 'always',
  build: {
    format: 'directory',
  },
  integrations: [mdx()],
  markdown: {
    processor: unified({
      remarkPlugins: [remarkMath],
      rehypePlugins: [[rehypeKatex, { output: 'htmlAndMathml' }]],
    }),
  },
  vite: {
    worker: {
      format: 'es',
    },
    resolve: {
      preserveSymlinks: false,
    },
  },
});
