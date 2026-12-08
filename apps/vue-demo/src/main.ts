import { createApp } from 'vue';
import App from './App.vue';
import '../../../packages/shared/src/style.css';

// 掛載 Vue 應用；共用基礎樣式提供兩框架一致的字體與表單外觀。
createApp(App).mount('#app');
