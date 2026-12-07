import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const licenseFiles = {
  'Fly me to the RI (0BSD)': './LICENSE',
  'Three.js': './node_modules/three/LICENSE',
  'Earcut 3.0.2 (included in Three.js)': './licenses/earcut-3.0.2.txt',
  'Lucide and Feather': './node_modules/lucide-static/LICENSE',
  'Barlow Condensed': './node_modules/@fontsource/barlow-condensed/LICENSE',
  'Space Mono': './node_modules/@fontsource/space-mono/LICENSE',
};

export default defineConfig({
  base: './',
  plugins: [
    viteSingleFile(),
    {
      name: 'game-license-notices',
      transformIndexHtml() {
        const notices = Object.entries(licenseFiles).map(([name, path]) =>
          name + '\n\n' + readFileSync(new URL(path, import.meta.url), 'utf8').trim()
        );
        return [{
          tag: 'script',
          attrs: { type: 'text/plain', id: 'license-notices' },
          children: notices.join('\n\n'),
          injectTo: 'body',
        }];
      },
    },
  ],
  build: { target: 'es2020', reportCompressedSize: false },
});
