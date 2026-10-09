/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fdf8f3',
          100: '#f9ecdf',
          500: '#e07b39',
          600: '#c9632a',
          700: '#a54e21',
        },
      },
    },
  },
  plugins: [],
};
