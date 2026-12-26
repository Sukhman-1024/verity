import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function stripTestIdsPlugin(enabled) {
  return {
    name: 'verity-strip-testids-prod',
    enforce: 'pre',
    transform(code, id) {
      if (!enabled) return null;
      if (!/\.(jsx|tsx)$/.test(id) || id.includes('node_modules')) return null;
      const cleaned = code.replace(
        /\s+data-testid=(?:"[^"]*"|'[^']*'|\{`(?:\\.|[^`])*`\}|\{[^}]*\})/g,
        ''
      );
      if (cleaned === code) return null;
      return { code: cleaned, map: null };
    },
  };
}

export default defineConfig(({ mode }) => {
  const isProd = mode === 'production';
  const keepTestIds = process.env.VITE_KEEP_TESTIDS === 'true';

  return {
    plugins: [stripTestIdsPlugin(isProd && !keepTestIds), react()],
    esbuild: isProd
      ? {
          legalComments: 'none',
          drop: ['debugger'],
          pure: ['console.log', 'console.debug', 'console.info'],
        }
      : undefined,
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[hash].js',
          chunkFileNames: 'assets/[hash].js',
          assetFileNames: 'assets/[hash].[ext]',
        },
      },
    },
  };
});
