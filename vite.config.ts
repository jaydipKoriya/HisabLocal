import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/apple-touch-icon.png",
        "icons/icon-192.svg",
        "icons/icon-512.svg",
        "manifest.webmanifest",
        "categories.json",
      ],
      manifest: false, // Using public/manifest.webmanifest
      devOptions: {
        enabled: true,
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,json,woff2}"],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        // Do not intercept HuggingFace/GitHub model weight downloads via Workbox;
        // WebLLM manages its own CacheStorage shard cache and 302 CDN redirects.
      },
    }),
  ],
  server: {
    allowedHosts: ["boxing-gruffly-dried.ngrok-free.dev"],
  },
  preview: {
    allowedHosts: ["boxing-gruffly-dried.ngrok-free.dev"],
  },
  optimizeDeps: {
    exclude: ["@mlc-ai/web-llm"],
  },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ["recharts"],
          pdf: ["pdfjs-dist"],
          excel: ["xlsx"],
        },
      },
    },
  },
});
