import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-ui": ["lucide-react", "@radix-ui/react-dialog", "@radix-ui/react-select", "@radix-ui/react-tabs"],
          "vendor-data": ["@supabase/supabase-js", "@tanstack/react-query", "zustand"],
          "vendor-charts": ["recharts"],
          "vendor-export": ["jspdf", "xlsx", "papaparse", "qrcode"],
        },
      },
    },
  },
}));
