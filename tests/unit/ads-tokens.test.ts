/**
 * Guardrail: the UI's colour and type follow the Atlassian Design System.
 *
 * - Every token annotated `/* ads: <token> *\/` (or `ads-dark:`) in styles.css
 *   must equal that token's value in the installed @atlaskit/tokens theme.
 * - Every colour literal in the app stylesheets must come from the ADS palette
 *   (theme values or the raw palette), so off-brand colours cannot creep back.
 * - The font stacks lead with the ADS families, and no stylesheet bundles a
 *   proprietary Atlassian font (Atlassian Sans/Mono, Charlie), which are not
 *   licensed for redistribution.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const PKG = join(ROOT, 'node_modules', '@atlaskit', 'tokens');
const ART = join(PKG, 'dist', 'esm', 'artifacts');
const STYLES = [
  'src/frontend/styles.css',
  'src/frontend/film/film.css',
  'src/frontend/glass.css',
  'src/frontend/motion.css',
  'src/frontend/web.css',
  'src/frontend/gate.css',
].map((f) => ({
  file: f,
  css: readFileSync(join(ROOT, f), 'utf8'),
}));
const MAIN = STYLES[0]!.css;
const read = (...p: string[]) => readFileSync(join(ART, ...p), 'utf8');

// The reference is the pinned devDependency, not whatever copy another package pulls in.
const PINNED = (
  JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    devDependencies: Record<string, string>;
  }
).devDependencies['@atlaskit/tokens'];
const INSTALLED = (JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { version: string })
  .version;

const THEME = { light: read('themes', 'atlassian-light.js'), dark: read('themes', 'atlassian-dark.js') };
const PALETTE = read('palettes-raw', 'palette-brand-refresh.js');
const TYPE = read('themes', 'atlassian-typography.js');

it('checks against the pinned @atlaskit/tokens', () => {
  expect(PINNED).toMatch(/^\d+\.\d+\.\d+$/);
  expect(INSTALLED).toBe(PINNED);
});

/** ADS token name → its CSS custom property, as the theme files spell it. */
function cssVar(token: string): string {
  return `--ds-${token
    .replace(/^color\./, '')
    .replace(/^elevation\./, '')
    .replace(/\./g, '-')}`;
}

function themeValue(mode: 'light' | 'dark', token: string): string | undefined {
  const re = new RegExp(`${cssVar(token).replace(/[-]/g, '\\-')}: ([^;]+);`);
  return re.exec(THEME[mode])?.[1]?.trim();
}

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').trim();

describe('ADS tokens in styles.css', () => {
  const annotated = [
    ...MAIN.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);[ \t]*\/\*\s*(ads|ads-dark):\s*([a-z0-9.]+)\s*\*\//gim),
  ]
    .map((m) => ({ prop: m[1]!, value: m[2]!, mode: m[3] === 'ads-dark' ? 'dark' : 'light', token: m[4]! }))
    // Font stacks are checked in "typography" below.
    .filter((a) => /^(color|elevation)\./.test(a.token));

  it('annotates the colour token block', () => {
    expect(annotated.length).toBeGreaterThanOrEqual(40);
  });

  it.each(annotated.map((a) => [a.prop, a.token, a.mode, a.value] as const))(
    '%s equals ADS %s (%s)',
    (_prop, token, mode, value) => {
      const official = themeValue(mode as 'light' | 'dark', token);
      expect(official, `token ${token} not found in the installed ${mode} theme`).toBeDefined();
      expect(norm(value)).toBe(norm(official!));
    },
  );
});

describe('palette discipline', () => {
  // Opaque colours: 6-digit values of the themes and the raw palette. Translucent
  // ones (#rrggbbaa) only as the exact 8-digit theme value, so a token such as
  // border #0B120E24 cannot pass as a solid #0B120E.
  const solid = new Set<string>(['ffffff', '000000']);
  const translucent = new Set<string>();
  for (const src of [THEME.light, THEME.dark, PALETTE])
    for (const m of src.matchAll(/#([0-9a-f]{6})([0-9a-f]{2})?\b/gi))
      (m[2] ? translucent : solid).add((m[1]! + (m[2] ?? '')).toLowerCase());
  const toHex = (...n: string[]) => n.map((x) => Number(x).toString(16).padStart(2, '0')).join('');
  const NAMED =
    /(?:^|[\s:,(])(white|black|red|green|blue|teal|gold|orange|purple|navy|gr[ae]y|silver|yellow|pink|cyan|magenta|lime|aqua|maroon|olive|indigo|violet|brown|coral|salmon|tomato|crimson|turquoise)\b(?![-\w])/gi;

  const offPalette = (raw: string): string[] => {
    const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    const off = new Set<string>();
    for (const m of css.matchAll(/#([0-9a-f]+)\b/gi)) {
      const h = m[1]!.toLowerCase();
      const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
      if (full.length === 6 && solid.has(full)) continue;
      if (h.length === 8 && translucent.has(h)) continue;
      off.add(`#${h}`); // including every 4-digit #rgba
    }
    for (const m of css.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) {
      const h = toHex(m[1]!, m[2]!, m[3]!);
      if (!solid.has(h)) off.add(`rgb #${h}`);
    }
    for (const m of css.matchAll(/rgba?\(\s*\d+\s+\d+|hsla?\(|hwb\(|lab\(|lch\(|oklab\(|oklch\(|color\(/gi))
      off.add(`unchecked syntax ${m[0]}`);
    for (const decl of css.matchAll(/[a-z-]+\s*:\s*([^;{}]+)/gi))
      for (const m of decl[1]!.matchAll(NAMED)) off.add(`named ${m[1]}`);
    return [...off];
  };

  it.each(STYLES.map((s) => [s.file, s.css] as const))('%s uses only ADS palette colours', (_f, css) => {
    expect(offPalette(css)).toEqual([]);
  });

  it('catches the ways an off-palette colour could slip back in', () => {
    for (const bad of [
      'a { color: #1f6f5c; }',
      'a { color: #fff8; }',
      'a { color: #abc; }',
      'a { color: #0b120e; }',
      'a { color: rgba(31, 111, 92, 0.5); }',
      'a { color: rgb(0 0 0 / 50%); }',
      'a { color: hsl(160 50% 30%); }',
      'a { color: teal; }',
      'a { border: 1px solid gold; }',
    ])
      expect(offPalette(bad), bad).not.toEqual([]);
    for (const ok of [
      'a { color: #1868db; }',
      'a { border-color: #0b120e24; }',
      'a { color: rgba(24, 104, 219, 0.4); }',
      'a { color: var(--ds-text-accent-teal); }',
      '/* teal */ a { color: transparent; }',
    ])
      expect(offPalette(ok), ok).toEqual([]);
  });
});

describe('typography', () => {
  const official = (v: string) => new RegExp(`${v}: ([^;]+);`).exec(TYPE)?.[1];
  const stack = (v: string) =>
    /--[a-z-]+:\s*([^;]+);/.exec(new RegExp(`${v}:[^;]+;`).exec(MAIN)?.[0] ?? '')?.[1];
  const tidy = (v: string) =>
    v
      .replace(/\\?["']/g, "'")
      .replace(/\s+/g, ' ')
      .trim();

  it('uses the ADS font stacks, with bundled Inter right after Atlassian Sans', () => {
    const body = tidy(official('--ds-font-family-body') || '');
    const code = tidy(official('--ds-font-family-code') || '');
    expect(body.startsWith("'Atlassian Sans', ")).toBe(true);
    expect(tidy(stack('--ds-font-family-body')!)).toBe(
      body.replace("'Atlassian Sans', ", "'Atlassian Sans', 'Inter Variable', "),
    );
    expect(tidy(stack('--ds-font-family-code')!)).toBe(code);
    expect(STYLES[1]!.css).toMatch(/'Atlassian Sans',\s*'Inter Variable'/);
  });

  it('sets headings at the ADS heading weight', () => {
    const weight = /--ds-font-heading-xlarge: normal (\d+) /.exec(TYPE)?.[1];
    expect(weight).toBeDefined();
    const marked = [...MAIN.matchAll(/font-weight:\s*(\d+);\s*\/\*\s*ads: font\.(?:heading|metric)/g)];
    expect(marked.length).toBeGreaterThanOrEqual(2);
    for (const m of marked) expect(m[1]).toBe(weight);
  });

  it('bundles only openly licensed fonts (no Atlassian Sans/Mono or Charlie files)', () => {
    for (const { css } of STYLES) {
      const faces = [...css.matchAll(/@font-face\s*{[^}]*}/g)].map((m) => m[0]);
      for (const face of faces) {
        expect(face).not.toMatch(/font-family:\s*['"]?(Atlassian|Charlie)/i);
        expect(face).toMatch(/@fontsource/);
      }
    }
  });

  it('sets only headline emphasis in the script accent (body text stays upright)', () => {
    const users: string[] = [];
    for (const { css } of STYLES)
      for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^}]*var\(--font-script\)/g))
        users.push(m[1]!.replace(/\s+/g, ' ').trim());
    expect(users.sort()).toEqual(['.film em', 'h1 em, h2 em']);
    expect(MAIN).toMatch(/--font-script:\s*'Dancing Script Variable'/);
  });

  it('sets the upright part of headlines in the bundled classic serif, body text untouched', () => {
    const glass = STYLES[2]!.css;
    expect(glass).toMatch(/--font-classic:\s*'Playfair Display Variable'/);
    expect(glass).toMatch(/h1,\s*h2,\s*h3,[^{]*\{\s*font-family: var\(--font-classic\)/);
    // The layer never restyles body text: no rule for body/p/html sets a font.
    expect(glass).not.toMatch(/(^|[\s,}])(body|html|p)\s*\{[^}]*font-family/);
    // Additive: loaded after the base sheet, which it does not replace.
    const main = readFileSync(join(ROOT, 'src/frontend/main.tsx'), 'utf8');
    expect(main.indexOf("import './glass.css'")).toBeGreaterThan(main.indexOf("import './styles.css'"));
  });

  it('uses none of the retired display faces', () => {
    for (const { css } of STYLES) expect(css).not.toMatch(/Fraunces|Bricolage|Serif CC|Iowan|Georgia/);
  });
});
