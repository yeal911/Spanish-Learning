import animate from 'tailwindcss-animate';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        /* ── 语义 token（shadcn 风格，全部指向 index.css 的 CSS 变量）── */
        border: {
          DEFAULT: 'rgb(var(--border) / <alpha-value>)',
          soft: 'rgb(var(--border-soft) / <alpha-value>)',
          faint: 'rgb(var(--border-faint) / <alpha-value>)',
        },
        input: 'rgb(var(--input) / <alpha-value>)',
        ring: 'rgb(var(--ring) / <alpha-value>)',
        background: 'rgb(var(--background) / <alpha-value>)',
        foreground: {
          DEFAULT: 'rgb(var(--foreground) / <alpha-value>)',
          secondary: 'rgb(var(--foreground-secondary) / <alpha-value>)',
          tertiary: 'rgb(var(--foreground-tertiary) / <alpha-value>)',
          faint: 'rgb(var(--foreground-faint) / <alpha-value>)',
          disabled: 'rgb(var(--foreground-disabled) / <alpha-value>)',
        },
        card: {
          DEFAULT: 'rgb(var(--card) / <alpha-value>)',
          foreground: 'rgb(var(--card-foreground) / <alpha-value>)',
        },
        popover: {
          DEFAULT: 'rgb(var(--popover) / <alpha-value>)',
          foreground: 'rgb(var(--popover-foreground) / <alpha-value>)',
        },
        primary: {
          DEFAULT: 'rgb(var(--primary) / <alpha-value>)',
          foreground: 'rgb(var(--primary-foreground) / <alpha-value>)',
          400: 'rgb(var(--primary-400) / <alpha-value>)',
          500: 'rgb(var(--primary-500) / <alpha-value>)',
          700: 'rgb(var(--primary-700) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'rgb(var(--secondary) / <alpha-value>)',
          foreground: 'rgb(var(--secondary-foreground) / <alpha-value>)',
        },
        muted: {
          DEFAULT: 'rgb(var(--muted) / <alpha-value>)',
          foreground: 'rgb(var(--muted-foreground) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          foreground: 'rgb(var(--accent-foreground) / <alpha-value>)',
          100: 'rgb(var(--accent-100) / <alpha-value>)',
          200: 'rgb(var(--accent-200) / <alpha-value>)',
          300: 'rgb(var(--accent-300) / <alpha-value>)',
        },
        destructive: {
          DEFAULT: 'rgb(var(--destructive) / <alpha-value>)',
          foreground: 'rgb(var(--destructive-foreground) / <alpha-value>)',
          50: 'rgb(var(--destructive-50) / <alpha-value>)',
          100: 'rgb(var(--destructive-100) / <alpha-value>)',
          200: 'rgb(var(--destructive-200) / <alpha-value>)',
          500: 'rgb(var(--destructive-500) / <alpha-value>)',
        },
        success: {
          DEFAULT: 'rgb(var(--success) / <alpha-value>)',
          foreground: 'rgb(var(--success-foreground) / <alpha-value>)',
          50: 'rgb(var(--success-50) / <alpha-value>)',
          100: 'rgb(var(--success-100) / <alpha-value>)',
          500: 'rgb(var(--success-500) / <alpha-value>)',
          700: 'rgb(var(--success-700) / <alpha-value>)',
        },
        warning: {
          DEFAULT: 'rgb(var(--warning) / <alpha-value>)',
          foreground: 'rgb(var(--warning-foreground) / <alpha-value>)',
          50: 'rgb(var(--warning-50) / <alpha-value>)',
          100: 'rgb(var(--warning-100) / <alpha-value>)',
          200: 'rgb(var(--warning-200) / <alpha-value>)',
          500: 'rgb(var(--warning-500) / <alpha-value>)',
          700: 'rgb(var(--warning-700) / <alpha-value>)',
          800: 'rgb(var(--warning-800) / <alpha-value>)',
        },
        info: {
          DEFAULT: 'rgb(var(--info) / <alpha-value>)',
          100: 'rgb(var(--info-100) / <alpha-value>)',
          500: 'rgb(var(--info-500) / <alpha-value>)',
        },
        completed: {
          DEFAULT: 'rgb(var(--completed) / <alpha-value>)',
          100: 'rgb(var(--completed-100) / <alpha-value>)',
          500: 'rgb(var(--completed-500) / <alpha-value>)',
        },
        highlight: {
          DEFAULT: 'rgb(var(--highlight) / <alpha-value>)',
          soft: 'rgb(var(--highlight-soft) / <alpha-value>)',
        },
        overlay: {
          DEFAULT: 'rgb(var(--overlay) / <alpha-value>)',
          strong: 'rgb(var(--overlay-strong) / <alpha-value>)',
        },

        /* ── 过渡期保留的原始色阶（仅 token 定义 / 映射层可引用，页面代码禁用）── */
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
      },
      boxShadow: {
        // 卡片常态：分层柔和阴影（色调随主题 --shadow-color 切换）
        soft: '0 1px 2px rgb(var(--shadow-color) / 0.04), 0 4px 12px rgb(var(--shadow-color) / 0.06)',
        // hover 抬升
        lift: '0 4px 8px rgb(var(--shadow-color) / 0.06), 0 12px 24px rgb(var(--shadow-color) / 0.10)',
        // 主按钮 / 焦点高光（主色调光晕，随主题 --shadow-glow 切换）
        glow: '0 2px 10px rgb(var(--shadow-glow) / 0.30)',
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
  plugins: [animate],
};
