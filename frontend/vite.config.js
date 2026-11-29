import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // Forward browser Socket.IO traffic to the FastAPI server container.
    proxy: {
      '/socket.io': {
        target: 'http://server:8000',
        ws: true,
      },
    },
  },
});
