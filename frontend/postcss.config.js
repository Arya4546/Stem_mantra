import { fileURLToPath } from "url";

// The config path is absolute so Tailwind also works when Next.js is started from another directory
// (in development the backend process serves this app with its own working directory).
export default {
  plugins: {
    tailwindcss: { config: fileURLToPath(new URL("./tailwind.config.ts", import.meta.url)) },
    autoprefixer: {},
  },
};
