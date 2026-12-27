// 窗口界面颜色 / 字体颜色：七色自由搭配，并自动保障文字可读性

export const COLOR_CHOICES = [
  { key: 'red', zh: '红', en: 'Red', hex: '#e11d48' },
  { key: 'orange', zh: '橙', en: 'Orange', hex: '#f97316' },
  { key: 'white', zh: '白', en: 'White', hex: '#ffffff' },
  { key: 'green', zh: '绿', en: 'Green', hex: '#10b981' },
  { key: 'blue', zh: '蓝', en: 'Blue', hex: '#2563eb' },
  { key: 'purple', zh: '紫', en: 'Purple', hex: '#8b5cf6' },
  { key: 'black', zh: '黑', en: 'Black', hex: '#111318' },
];

export const COLOR_HEX = Object.fromEntries(COLOR_CHOICES.map((c) => [c.key, c.hex]));
const CHROMATIC = new Set(['red', 'orange', 'green', 'blue', 'purple']);

// 各窗口颜色的四层配色：画布 / 结构面板 / 浮起卡片 / 边框
const SURFACES = {
  white: {
    dark: false, bg: '#e9edf5', surface: '#f7f9fd', surface2: '#eef2f9', surface3: '#e2e8f3',
    card: '#ffffff', cardBorder: '#d2dbec', cardBorderHover: '#b5c2de', border: '#d6deec',
    borderStrong: '#c1cce1', chatBg: '#eef2f8', accent: '#6366f1',
  },
  black: {
    dark: true, bg: '#0b0e15', surface: '#141824', surface2: '#1a1f2e', surface3: '#222838',
    card: '#1c2232', cardBorder: '#333c54', cardBorderHover: '#4a587a', border: '#2a3144',
    borderStrong: '#3c4660', chatBg: '#0f131d', accent: '#818cf8',
  },
  red: {
    dark: true, bg: '#1e0d13', surface: '#31151f', surface2: '#3d1b28', surface3: '#4d2333',
    card: '#371823', cardBorder: '#6b2c42', cardBorderHover: '#94405e', border: '#542136',
    borderStrong: '#762f4a', chatBg: '#261019', accent: '#fb7185',
  },
  orange: {
    dark: false, bg: '#f6e9dd', surface: '#fdf5ed', surface2: '#f9ecdf', surface3: '#f2ddc8',
    card: '#fffaf4', cardBorder: '#e8c9a8', cardBorderHover: '#d8ae84', border: '#edd3b8',
    borderStrong: '#dfbc98', chatBg: '#fbf1e7', accent: '#ea580c',
  },
  green: {
    dark: false, bg: '#e3f2ea', surface: '#f2faf5', surface2: '#eaf6ef', surface3: '#d8ecdf',
    card: '#ffffff', cardBorder: '#b8dcc6', cardBorderHover: '#93c5a8', border: '#c6e3d1',
    borderStrong: '#a9d4b9', chatBg: '#ebf6f0', accent: '#059669',
  },
  blue: {
    dark: true, bg: '#0b152b', surface: '#132246', surface2: '#192c58', surface3: '#20386d',
    card: '#1a2d59', cardBorder: '#2f4c8f', cardBorderHover: '#4468b8', border: '#264075',
    borderStrong: '#36579c', chatBg: '#0f1b36', accent: '#60a5fa',
  },
  purple: {
    dark: true, bg: '#150e26', surface: '#221640', surface2: '#2b1d50', surface3: '#362664',
    card: '#271a4a', cardBorder: '#493279', cardBorderHover: '#65489f', border: '#3a2768',
    borderStrong: '#523985', chatBg: '#1a1130', accent: '#a78bfa',
  },
};

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function rgbToHex(rgb) {
  return '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}
function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}
function luminance(hex) {
  const c = hexToRgb(hex).map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
// 在尽量保留所选色相的前提下，朝黑/白微调直到达到最低对比度
function ensureContrast(fg, bg, minRatio) {
  if (contrast(fg, bg) >= minRatio) return { hex: fg, adjusted: false };
  const target = luminance(bg) > 0.45 ? '#000000' : '#ffffff';
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(mix(fg, target, mid), bg) >= minRatio) hi = mid; else lo = mid;
  }
  return { hex: mix(fg, target, hi), adjusted: true };
}

export function normalizeTheme(settings = {}) {
  const VALID = new Set(COLOR_CHOICES.map((c) => c.key));
  let surfaceColor = VALID.has(settings.surfaceColor) ? settings.surfaceColor : null;
  let fontColor = VALID.has(settings.fontColor) ? settings.fontColor : null;
  // 兼容旧版本仅保存 theme / accent 的配置
  if (!surfaceColor) surfaceColor = settings.theme === 'dark' ? 'black' : 'white';
  if (!fontColor) fontColor = settings.theme === 'dark' ? 'white' : 'black';
  const style = ['layered', 'classic', 'contrast'].includes(settings.style) ? settings.style : 'layered';
  return { surfaceColor, fontColor, style };
}

export function buildThemeVars(settings = {}) {
  const { surfaceColor, fontColor, style } = normalizeTheme(settings);
  const surface = SURFACES[surfaceColor] || SURFACES.white;
  const rawFont = COLOR_HEX[fontColor] || '#111318';
  const baseCard = surface.card;
  const rawContrast = contrast(rawFont, baseCard);
  const lowContrast = rawContrast < 4.5;

  const text = ensureContrast(rawFont, baseCard, 7).hex;
  const text2 = ensureContrast(mix(text, baseCard, 0.28), baseCard, 4.5).hex;
  const text3 = ensureContrast(mix(text, baseCard, 0.5), baseCard, 3.2).hex;

  // 字体若选了彩色，则同时作为强调色；否则沿用窗口配色的强调色
  let accent = CHROMATIC.has(fontColor) ? ensureContrast(rawFont, baseCard, 4.0).hex : surface.accent;
  if (style === 'contrast') accent = ensureContrast(accent, baseCard, 5.5).hex;
  const accentHover = mix(accent, surface.dark ? '#ffffff' : '#000000', 0.16);
  const onAccent = contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : '#0b0e15';

  const vars = {
    '--bg': surface.bg,
    '--surface': surface.surface,
    '--surface-2': surface.surface2,
    '--surface-3': surface.surface3,
    '--card': baseCard,
    '--card-border': surface.cardBorder,
    '--card-border-hover': surface.cardBorderHover,
    '--border': surface.border,
    '--border-strong': surface.borderStrong,
    '--chat-bg': surface.chatBg,
    '--text': text,
    '--text-2': text2,
    '--text-3': text3,
    '--accent': accent,
    '--accent-hover': accentHover,
    '--accent-soft': rgba(accent, surface.dark ? 0.2 : 0.14),
    '--on-accent': onAccent,
    '--user-bubble': mix(accent, baseCard, surface.dark ? 0.72 : 0.85),
    '--shadow': surface.dark
      ? '0 2px 8px rgba(0,0,0,.3), 0 12px 30px rgba(0,0,0,.22)'
      : '0 1px 2px rgba(15,23,42,.05), 0 4px 14px rgba(15,23,42,.05)',
    '--card-shadow': surface.dark
      ? '0 2px 6px rgba(0,0,0,.38), 0 12px 28px -6px rgba(0,0,0,.5)'
      : '0 1px 2px rgba(15,23,42,.07), 0 8px 22px -6px rgba(15,23,42,.14)',
    '--card-shadow-hover': surface.dark
      ? '0 6px 14px rgba(0,0,0,.44), 0 20px 40px -8px rgba(0,0,0,.62)'
      : '0 4px 10px rgba(15,23,42,.09), 0 16px 32px -8px rgba(15,23,42,.2)',
    '--card-stripe': `linear-gradient(90deg, ${accent}, transparent 72%)`,
  };

  if (style === 'classic') {
    vars['--bg'] = mix(surface.bg, surface.surface, 0.4);
    vars['--card'] = surface.surface;
    vars['--card-border'] = surface.border;
    vars['--card-border-hover'] = surface.borderStrong;
    vars['--chat-bg'] = vars['--bg'];
    vars['--card-shadow'] = vars['--shadow'];
    vars['--card-shadow-hover'] = vars['--shadow'];
    vars['--card-stripe'] = 'none';
    vars['--text'] = ensureContrast(rawFont, vars['--card'], 7).hex;
    vars['--text-2'] = ensureContrast(mix(vars['--text'], vars['--card'], 0.28), vars['--card'], 4.5).hex;
    vars['--text-3'] = ensureContrast(mix(vars['--text'], vars['--card'], 0.5), vars['--card'], 3.2).hex;
  } else if (style === 'contrast') {
    const edge = surface.dark ? '#ffffff' : '#000000';
    vars['--card-border'] = mix(surface.cardBorder, edge, 0.36);
    vars['--card-border-hover'] = mix(surface.cardBorder, edge, 0.55);
    vars['--border'] = mix(surface.border, edge, 0.26);
    vars['--border-strong'] = mix(surface.borderStrong, edge, 0.36);
    vars['--card-shadow'] = `0 2px 0 ${rgba(mix(surface.bg, edge, 0.35), .22)}, 0 10px 24px -6px rgba(0,0,0,.3)`;
    vars['--card-shadow-hover'] = `0 3px 0 ${rgba(mix(surface.bg, edge, 0.4), .3)}, 0 18px 34px -8px rgba(0,0,0,.36)`;
    vars['--card-stripe'] = `linear-gradient(90deg, ${accent}, transparent 55%)`;
    vars['--text'] = ensureContrast(rawFont, vars['--card'], 10).hex;
  }

  // 设置弹窗中的风格缩略预览实时跟随当前配色
  vars['--pv-canvas'] = vars['--bg'];
  vars['--pv-panel'] = vars['--surface'];
  vars['--pv-card'] = vars['--card'];
  vars['--pv-border'] = vars['--border-strong'];
  vars['--pv-card-border'] = vars['--card-border'];
  vars['--pv-shadow'] = vars['--card-shadow'];

  return { vars, surfaceColor, fontColor, style, lowContrast, rawContrast };
}

export function applyTheme(settings = {}) {
  const result = buildThemeVars(settings);
  const root = document.documentElement;
  for (const [key, value] of Object.entries(result.vars)) root.style.setProperty(key, value);
  root.dataset.theme = (SURFACES[result.surfaceColor] || SURFACES.white).dark ? 'dark' : 'light';
  root.dataset.style = result.style;
  root.dataset.surface = result.surfaceColor;
  root.dataset.font = result.fontColor;
  return result;
}
