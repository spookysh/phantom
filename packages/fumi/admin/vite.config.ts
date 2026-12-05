import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"

export default defineConfig({
  base: "/wp-admin/",
  plugins: [tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsDir: "assets",
    sourcemap: false
  },
  resolve: {
    alias: {
      "~": new URL("./src", import.meta.url).pathname,
      "#ui": new URL("./src/ui", import.meta.url).pathname,
      "#lib": new URL("./src/lib", import.meta.url).pathname
    }
  },
  server: {
    proxy: {
      "/wp-json": "http://localhost:8795",
      "/wp-content": "http://localhost:8795",
      "/__health": "http://localhost:8795"
    }
  }
})
