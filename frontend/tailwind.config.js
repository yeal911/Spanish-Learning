/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fdf8f3',
          100: '#f9ecdf',
          200: '#f4d9c0',
          300: '#eebb92',
          400: '#e99c62',
          500: '#e07b39',
          600: '#c9632a',
          700: '#a54e21',
          800: '#8f4119',
          900: '#733413',
        },
        // 点缀色（深青）：仅用于高光 / 徽标 / 进度等少量场景，与 brand 暖橙互补。
        accent: {
          50: '#effaf8',
          100: '#c9f2ec',
          200: '#9ce6da',
          500: '#12968a',
          600: '#0e7c72',
          700: '#0b635b',
        },
      },
      boxShadow: {
        // 卡片常态：分层柔和阴影
        soft: '0 1px 2px rgba(64, 42, 24, 0.04), 0 4px 12px rgba(64, 42, 24, 0.06)',
        // hover 抬升
        lift: '0 4px 8px rgba(64, 42, 24, 0.06), 0 12px 24px rgba(64, 42, 24, 0.10)',
        // 主按钮 / 焦点高光（brand 色调光晕）
        glow: '0 2px 10px rgba(201, 99, 42, 0.30)',
      },
      keyframes: {
        'fade-in-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'float-slow': {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-16px)' },
        },
      },
      animation: {
        'fade-in-up': 'fade-in-up 200ms ease-out both',
        'scale-in': 'scale-in 180ms ease-out both',
        'float-slow': 'float-slow 20s ease-in-out infinite',
      },
      transitionTimingFunction: {
        'out-fast': 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
    },
  },
  plugins: [],
};
