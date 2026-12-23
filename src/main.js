import './styles.css';
import { Game } from './game/Game.js';
import { MISSIONS } from './game/campaign.js';

const loading = document.getElementById('loading');

function fail(title, text) {
  loading.replaceChildren(Object.assign(document.createElement('h2'), { textContent: title }), Object.assign(document.createElement('p'), { textContent: text }));
  loading.classList.add('failed');
}

// Let the first paint happen before the heavy setup, and wait for the typefaces
// the instruments are drawn with.
const fonts = Promise.all(['800 40px "Big Shoulders Display"', '500 20px "IBM Plex Mono"', '600 16px "Instrument Sans"'].map((f) => document.fonts?.load(f))).catch(() => {});
Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]).then(() => requestAnimationFrame(async () => {
  try {
    const canvas = document.getElementById('scene');
    if (!document.createElement('canvas').getContext('webgl2')) {
      fail('Seu navegador não tem WebGL 2', 'O jogo precisa dele para desenhar o Sol. Tente a versão atual do Chrome, Edge, Firefox ou Safari, com a aceleração de hardware ligada.');
      return;
    }
    const game = new Game(canvas);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); loading.classList.remove('done'); fail('A placa de vídeo reiniciou', 'Recarregue a página para continuar. Seu progresso está salvo.'); });
    await game.prepare((f) => loading.style.setProperty('--p', f.toFixed(3)));
    if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { game, missions: MISSIONS });
    requestAnimationFrame(() => loading.classList.add('done'));
  } catch (err) {
    console.error(err);
    fail('Não foi possível iniciar', 'Algo falhou ao preparar os gráficos. Recarregue a página; se continuar, atualize o navegador ou o driver de vídeo.');
  }
}));
