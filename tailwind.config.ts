// tailwind.config.ts
import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Designfarben (nutzen wir direkt im JSX als hex, aber hier als Token falls du willst)
        bg: '#0A0B12',
        surface: '#0B0C15',
        borderc: '#2A2D3F',
        dim: '#9AA3B2',
        violet: { 300: '#C084FC', 500: '#7C3AED' },
      },
      boxShadow: {
        glow: '0 0 40px rgba(124,58,237,0.25)',
      },
      borderRadius: {
        xl: '1rem',
        '2xl': '1.25rem',
      },
    },
  },
  plugins: [],
};

export default config;
