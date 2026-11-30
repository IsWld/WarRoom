/**
 * Game menu (top-bar button, or F10): save in the browser, load or delete saves, export a save
 * to a file and import one.
 */
import type { GameController } from '../game/controller.ts';
import { deleteSave, exportSave, importSaveFile, listSaves, readSave } from '../sim/saves.ts';
import { el } from './dom.ts';

export function createGameMenu(game: GameController, slot: HTMLElement, parent: HTMLElement): void {
  const open = el('button', {
    className: 'toggle-button',
    textContent: 'Menu',
    title: 'Save and load (F10)',
  });
  slot.append(open);
  const list = el('div', { className: 'menu-saves' });
  const status = el('p', { className: 'menu-status' });
  const name = el('input', { className: 'cp-input', placeholder: 'Save name (optional)' });
  const file = el('input', { type: 'file', accept: '.warroom,.json' });
  file.style.display = 'none';
  const close = () => box.classList.add('hidden');
  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.classList.toggle('cp-bad', bad);
  };

  const refresh = async () => {
    list.replaceChildren(el('p', { className: 'cp-muted', textContent: 'Loading…' }));
    let saves: Awaited<ReturnType<typeof listSaves>> = [];
    try {
      saves = await listSaves();
    } catch (error) {
      list.replaceChildren(
        el('p', { className: 'cp-bad', textContent: `Saves unavailable: ${String(error)}` }),
      );
      return;
    }
    if (saves.length === 0) {
      list.replaceChildren(el('p', { className: 'cp-muted', textContent: 'No saves yet.' }));
      return;
    }
    list.replaceChildren(
      ...saves.map((s) => {
        const load = el('button', { className: 'cp-btn', textContent: 'Load' });
        load.addEventListener('click', async () => {
          const text = await readSave(s.id);
          if (!text) return say('That save is gone.', true);
          await doLoad(text);
        });
        const del = el('button', { className: 'cp-btn small', textContent: '×', title: 'Delete' });
        del.addEventListener('click', async () => {
          await deleteSave(s.id);
          await refresh();
        });
        const exp = el('button', {
          className: 'cp-btn small',
          textContent: '↓',
          title: 'Export to a file',
        });
        exp.addEventListener('click', async () => {
          const text = await readSave(s.id);
          if (text) await exportSave(s.meta.name.replace(/[^\w ,-]+/g, ''), text);
        });
        return el('div', { className: 'cp-row menu-save' }, [
          el('span', {}, [
            el('strong', { textContent: s.meta.name }),
            el('div', {
              className: 'cp-muted',
              textContent: `${new Date(s.meta.savedAt).toLocaleString()} · ${Math.ceil(s.bytes / 1024)} KB`,
            }),
          ]),
          el('span', { className: 'cp-stepper' }, [load, exp, del]),
        ]);
      }),
    );
  };

  const doLoad = async (text: string) => {
    try {
      const warnings = await game.load(text);
      say(warnings.length ? warnings.join(' ') : 'Loaded.', warnings.length > 0);
      if (!warnings.length) close();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  };

  const save = el('button', { className: 'cp-btn', textContent: 'Save game' });
  save.addEventListener('click', async () => {
    try {
      const saved = await game.save(name.value);
      name.value = '';
      say(`Saved "${saved}".`);
      await refresh();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  });
  const exportNow = el('button', { className: 'cp-btn', textContent: 'Export current game' });
  exportNow.addEventListener('click', async () => {
    await exportSave(`warroom-${Date.now()}`, await game.saveText());
  });
  const importButton = el('button', { className: 'cp-btn', textContent: 'Import a save file' });
  importButton.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) await doLoad(await importSaveFile(f));
  });
  const closeButton = el('button', {
    className: 'close-button',
    textContent: '×',
    title: 'Close (Esc)',
  });
  closeButton.addEventListener('click', close);

  const box = el('div', { className: 'event-modal hidden' }, [
    el('div', { className: 'event-box menu-box' }, [
      closeButton,
      el('h2', { textContent: 'Game' }),
      el('div', { className: 'cp-row' }, [name, save]),
      el('div', { className: 'cp-actions' }, [exportNow, importButton]),
      status,
      el('h3', { className: 'cp-h', textContent: 'Saved games' }),
      list,
      file,
    ]),
  ]);
  parent.append(box);
  const show = () => {
    game.setPaused(true);
    say('');
    box.classList.remove('hidden');
    void refresh();
  };
  open.addEventListener('click', show);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F10') {
      e.preventDefault();
      if (box.classList.contains('hidden')) show();
      else close();
    } else if (e.key === 'Escape' && !box.classList.contains('hidden')) close();
  });
}
