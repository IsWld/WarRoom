/**
 * Game controls in the top bar: pause and speed, the country the player controls, and the
 * debug console (toggle with the ` key).
 */
import type { CountryDef } from '../../../engine/src/content/schemas.ts';
import type { GameController } from '../game/controller.ts';
import { isTyping } from '../map/camera-controls.ts';
import { el } from './dom.ts';

export function createGameControls(
  game: GameController,
  slots: { time: HTMLElement; player: HTMLElement },
  countries: readonly CountryDef[],
  consoleParent: HTMLElement,
): void {
  // --- Pause and speed ---
  const pause = el('button', { className: 'pause-button', title: 'Pause / resume (Space)' });
  pause.addEventListener('click', () => game.togglePause());
  const pips = [1, 2, 3, 4, 5].map((n) => {
    const b = el('button', { className: 'speed-pip', title: `Speed ${n} ([ and ] change speed)` });
    b.addEventListener('click', () => game.setSpeed(n));
    return b;
  });
  slots.time.append(pause, el('div', { className: 'speed-pips' }, pips));

  // --- Player country ---
  const tags = game.tags.slice(1);
  const names = new Map(countries.map((c) => [c.id, c.name]));
  const select = el('select', { className: 'player-select', title: 'The country you control' });
  select.append(el('option', { value: '', textContent: 'Observe (AI runs everyone)' }));
  for (const tag of [...tags].sort((a, b) => (names.get(a) ?? a).localeCompare(names.get(b) ?? b)))
    select.append(el('option', { value: tag, textContent: `${names.get(tag) ?? tag} (${tag})` }));
  select.addEventListener('change', () => {
    void game.setPlayer(select.value || null);
    select.blur();
  });
  slots.player.append(el('label', { className: 'player-label', textContent: 'Play as' }), select);

  const paint = () => {
    pause.textContent = game.paused ? '▶ Paused' : '❚❚';
    pause.classList.toggle('paused', game.paused);
    pips.forEach((b, i) => b.classList.toggle('on', i < game.speed));
    select.value = game.playerTag ?? '';
  };
  game.onChange(paint);
  paint();

  // --- Console ---
  const output = el('pre', { className: 'console-output' });
  const input = el('input', {
    className: 'console-input',
    placeholder: 'Type "help" and press Enter',
    spellcheck: false,
  });
  const box = el('div', { className: 'console hidden' }, [output, input]);
  consoleParent.append(box);
  const print = (text: string) => {
    output.textContent = `${output.textContent ?? ''}${text}\n`.split('\n').slice(-40).join('\n');
    output.scrollTop = output.scrollHeight;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const line = input.value.trim();
      input.value = '';
      if (!line) return;
      print(`> ${line}`);
      void game.console(line).then(print);
    } else if (e.key === 'Escape' || e.key === '`') {
      e.preventDefault();
      box.classList.add('hidden');
      input.blur();
    }
    e.stopPropagation();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === '`' && !isTyping()) {
      e.preventDefault();
      box.classList.toggle('hidden');
      if (!box.classList.contains('hidden')) input.focus();
      return;
    }
    if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      game.togglePause();
    } else if (e.key === ']') game.setSpeed(game.speed + 1);
    else if (e.key === '[') game.setSpeed(game.speed - 1);
  });
}
