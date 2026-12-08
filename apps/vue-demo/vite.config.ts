import { defineConfig, searchForWorkspaceRoot } from 'vite';
import plugin from '@vitejs/plugin-vue';
import { messageServer } from './message-server';
const proxy = { '/api': 'http://127.0.0.1:3001' };
export default defineConfig({plugins:[plugin(),messageServer()],server:{host:'127.0.0.1',port:5173,strictPort:true,proxy,fs:{allow:[searchForWorkspaceRoot(process.cwd())]}},preview:{host:'127.0.0.1',port:5173,strictPort:true,proxy}});
