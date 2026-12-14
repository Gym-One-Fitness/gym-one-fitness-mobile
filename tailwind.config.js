const { type, space, themes, targetMin } = require('./src/ui/tokens.json');

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: Object.fromEntries(Object.keys(themes.light).map(name => [name, `var(--${name})`])),
      spacing: Object.fromEntries(Object.entries(space).map(([name, size]) => [name, `${size}px`])),
      minHeight: { target: `${targetMin}px` },
      minWidth: { target: `${targetMin}px` },
      fontSize: Object.fromEntries(Object.entries(type).map(([name, token]) => [
        name,
        [`${token.size}px`, { lineHeight: `${token.lineHeight}px`, fontWeight: String(token.weight) }],
      ])),
    },
  },
};
