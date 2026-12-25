import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { applyTextSize, textSize } from './lib/textSize.svelte';
import { applyTheme, theme } from './lib/theme.svelte';

applyTheme(theme.choice);
applyTextSize(textSize.choice);
mount(App, { target: document.getElementById('app')! });
