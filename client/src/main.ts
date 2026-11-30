/**
 * Entry point: shows the loading screen, loads content and the map step by step, then starts
 * the map screen. Content or map errors are shown in a panel instead of crashing.
 */
import { startApp, type AppHandle } from './app.ts';
import { buildModel, decodeImage, findMapImage, loadContent, makeWorld } from './boot/load.ts';
import type { CountryDef, Defines, SetupDef } from '../../engine/src/content/schemas.ts';
import type { GameRuleDef } from '../../engine/src/scenario.ts';
import { startGame } from './game/controller.ts';
import { checkWebGl } from './map/renderer.ts';
import { createGameControls } from './ui/game-controls.ts';
import { createCountryPanel } from './ui/country-panel.ts';
import { createGameMenu } from './ui/game-menu.ts';
import { createNotifier, showGameOver } from './ui/notifications.ts';
import { createTips } from './ui/tips.ts';
import { showPregame } from './ui/pregame.ts';
import { showErrorPanel } from './ui/errors.ts';
import { createLoadingScreen, nextFrame } from './ui/loading.ts';

declare global {
  interface Window {
    /** Debug/test hooks; see AppHandle. */
    __warroom?: AppHandle;
    /** The running game; see GameController. */
    __warroomGame?: import('./game/controller.ts').GameController;
    /** Set when startup finished: 'ready' or 'error'. */
    __warroomStatus?: 'ready' | 'error';
  }
}

async function boot(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;
  root.replaceChildren();
  const loading = createLoadingScreen(root);
  const fail = (title: string, errors: Parameters<typeof showErrorPanel>[2], hint?: string) => {
    loading.remove();
    showErrorPanel(root, title, errors, hint);
    window.__warroomStatus = 'error';
  };

  try {
    loading.set(0.05, 'Reading content…');
    await nextFrame();
    const step = loadContent();
    if (step.errors.length > 0) {
      return fail(
        `${step.errors.length} content error${step.errors.length === 1 ? '' : 's'}`,
        step.errors,
        'Fix these in the mod files and reload.',
      );
    }
    const map = step.map!;

    const probe = document.createElement('canvas');
    const glProblem = checkWebGl(probe, map.width, map.height);
    if (glProblem) return fail('Cannot draw the map', [{ mod: 'renderer', message: glProblem }]);

    const url = findMapImage(step);
    if (!url) {
      return fail('Map image missing', [
        { mod: 'map', file: map.image, message: 'No loaded mod contains this image.' },
      ]);
    }
    loading.set(0.2, 'Loading map image…');
    await nextFrame();
    const image = await decodeImage(url);

    loading.set(0.45, `Building ${map.width}×${map.height} province map…`);
    await nextFrame();
    const { model, errors } = buildModel(step, image);
    if (!model) return fail('The map does not match its province list', errors);

    loading.set(0.75, 'Preparing renderer…');
    await nextFrame();
    const world = makeWorld(step, model);
    const handle = startApp(root, {
      world,
      map,
      ...(step.usingSample ? { notice: 'Sample map' } : {}),
    });
    loading.set(1, 'Ready');
    await handle.frame();
    loading.remove();
    window.__warroom = handle;

    // Pre-game choices, then the simulation.
    const game = (step.content.defines as Defines).game;
    const setups = (step.content.collections.setups ?? []) as SetupDef[];
    const countries = (step.content.collections.countries ?? []) as CountryDef[];
    const playable = [...new Set(Object.values(world.setup?.states ?? {}).map((s) => s.owner))];
    const choices = await showPregame(root, {
      setups,
      countries,
      playable,
      rules: (step.content.collections.game_rules ?? []) as unknown as GameRuleDef[],
      defaultSeed: game?.default_seed ?? 1936,
      defaultCountry: playable.includes('GER') ? 'GER' : playable[0],
    });
    const controller = await startGame({
      content: step.content,
      model,
      setupId: choices.setupId,
      seed: choices.seed,
      speeds: game?.speeds ?? [2, 6, 24, 72, 240],
      rules: choices.rules,
      playerTag: choices.playerTag,
      app: handle,
      onError: (message) => console.error('Simulation error:', message),
    });
    createGameControls(controller, handle.slots, countries, root);
    const stateNames = new Map(world.states.map((s) => [s.id, s.name]));
    const panel = createCountryPanel(root, handle.slots.player, {
      content: step.content,
      stateIndex: (id) => model.stateIds.indexOf(id),
      stateName: (id) => stateNames.get(id) ?? id,
      countryName: (tag) => countries.find((c) => c.id === tag)?.name ?? tag,
      countries: () => controller.liveCountries(),
      deployProvince: () => controller.deployProvince(),
      execute: (commands) => controller.execute(commands),
      pause: () => controller.setPaused(true),
    });
    const contentName = (collection: string) => {
      const m = new Map(
        ((step.content.collections[collection] ?? []) as { id: string; name?: string }[]).map(
          (r) => [r.id, r.name ?? r.id],
        ),
      );
      return (id: string) => m.get(id) ?? id;
    };
    const countryName = contentName('countries');
    const notifier = createNotifier(root, handle.slots.player, {
      country: countryName,
      focus: contentName('focuses'),
      tech: contentName('technologies'),
      date: () => controller.dateText(),
    });
    let wasAlive = true;
    let watchedTag = '';
    const tips = createTips((text) => notifier.toast(text));
    controller.onView((view) => {
      panel.update(view);
      notifier.update(view);
      tips(view);
      if (!view) return;
      if (view.tag !== watchedTag) {
        watchedTag = view.tag;
        wasAlive = true;
      }
      const alive = controller.liveCountries().includes(view.tag);
      if (wasAlive && !alive)
        showGameOver(root, `${countryName(view.tag)} has been annexed. Its war is over.`);
      wasAlive = alive;
    });
    createGameMenu(controller, handle.slots.player, root);
    notifier.toast('Press H for controls. Space starts and pauses time.');
    window.__warroomGame = controller;
    window.__warroomStatus = 'ready';
  } catch (error) {
    console.error(error);
    fail('Startup failed', [
      { mod: 'client', message: error instanceof Error ? error.message : String(error) },
    ]);
  }
}

void boot();
