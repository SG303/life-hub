import { mount } from 'svelte';
import './app.css';
import { renewLanguage } from './lib/i18n/index.svelte';
import { applyTextSize, textSize } from './lib/textSize.svelte';
import { applyTheme, theme } from './lib/theme.svelte';
import Root from './Root.svelte';

renewLanguage();
applyTheme(theme.choice);
applyTextSize(textSize.choice);
mount(Root, { target: document.getElementById('app')! });
