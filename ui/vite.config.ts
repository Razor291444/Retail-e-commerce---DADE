import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// En développement (npm run dev), les appels API passent par la passerelle lancée avec Docker.
export default defineConfig({ plugins: [react()], server: { proxy: { "/v1": "http://localhost:80" } } });
