import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
const target = process.env.TAIGA_API ?? 'http://127.0.0.1:8081';
export default defineConfig({ plugins: [react()], server: { proxy: { '/api': target, '/health': target } }, preview: { proxy: { '/api': target, '/health': target } } });
