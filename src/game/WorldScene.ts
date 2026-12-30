import Phaser from 'phaser';
import { PropBaker } from './propBaker.ts';
import { mountBonusStats, mountGradeDef } from '../core/mounts.ts';
import { FixedTickClock } from '../core/clock.ts';
import type { AttackStyle, WorldState } from '../core/simulation.ts';
import { Simulation } from '../core/simulation.ts';
import type { CombatFeedback, MonsterActor } from '../core/combat/types.ts';
import { shapeOutline } from '../core/world/collision.ts';
import { parseTileset } from '../core/world/tiled.ts';
import type { TilesetTile, ZoneMap } from '../core/world/types.ts';
import { commandsForHotkeys } from './debugHotkeys.ts';
import { passiveText } from '../core/loot/roll.ts';
import { simProbeEnabled } from '../ui/debugQuery.ts';
import { getDebugState, patchDebug } from '../ui/debugStore.ts';
import { patchHud } from '../ui/hudStore.ts';
import { setHiddenEntranceView } from '../ui/HiddenEntrance.tsx';
import { setQuestState, type QuestView } from '../ui/questStore.ts';
import { setClassState, type ClassState } from '../ui/classStore.ts';
import { classBonusStats } from '../core/classes/rules.ts';
import { STAT_IDS } from '../core/progression.ts';
import { anyPanelOpen, isPanelOpen } from '../ui/panelStore.ts';
import { blocksGameplayInput, releaseFocus } from '../ui/typingTarget.ts';
import { cameraWorldBounds, footDepth, isoProject, pixelToTile, type IsoMetrics } from './iso.ts';
import { tileUrl } from './tileImages.ts';
import tilesetJson from '../../content/maps/journey-iso.tsj';

const tileset = parseTileset(tilesetJson);
const artById = new Map<number, TilesetTile>(tileset.tiles.map((tile) => [tile.id, tile]));

const ZONE_CAPTION: Record<string, string> = {
  town: 'Starter town · WASD move · click attacks · 1–3 styles · Space dodge · Q F R skills · E talk · L quests · C character · I inventory · ` debug',
  overworld:
    'Overworld · click attacks · 1 melee · 2 magic · 3 ranged · Space dodge · Q F R skills · L quests · C character · I inventory',
  dungeon:
    "Dungeon · the Warden's Hall lies north · step out of red circles · Space dodge · L quests · C character · I inventory",

  'hidden-dungeon':
    'Whispering Hollow · stronger monsters · rare mounts · walk south to return to the Wilds · Space dodge · C character · I inventory',

  wilds:
    'The Wilds · reached from the town east gate or the overworld East Road · click attacks · Space dodge · L quests · C character · I inventory',
};

const ZONE_CLEAR: Record<string, string> = {
  town: '#8e887c',
  overworld: '#3d8a48',
  dungeon: '#6c6876',
  wilds: '#4a7f3c',
  'hidden-dungeon': '#304c4e',
};

const CAMP_LABEL: Record<string, string> = {
  wolf: 'Wolves',
  boar: 'Boars',
  bandit: 'Bandits',
  slime: 'Slimes',
};

interface MoveKeys {
  up: Phaser.Input.Keyboard.Key;
  down: Phaser.Input.Keyboard.Key;
  left: Phaser.Input.Keyboard.Key;
  right: Phaser.Input.Keyboard.Key;
  melee: Phaser.Input.Keyboard.Key;
  magic: Phaser.Input.Keyboard.Key;
  ranged: Phaser.Input.Keyboard.Key;
  dodge: Phaser.Input.Keyboard.Key;
  skillOne: Phaser.Input.Keyboard.Key;
  skillTwo: Phaser.Input.Keyboard.Key;
  /** R: skill 3 while alive with a class, respawn on the death screen. */
  respawn: Phaser.Input.Keyboard.Key;
  god: Phaser.Input.Keyboard.Key;
  kill: Phaser.Input.Keyboard.Key;
  spawn: Phaser.Input.Keyboard.Key;
}

interface ActorView {
  sprite: Phaser.GameObjects.Sprite;
  bar: Phaser.GameObjects.Graphics;
  name: Phaser.GameObjects.Text;
}

export class WorldScene extends Phaser.Scene {
  private sim: Simulation | null = null;
  private clock: FixedTickClock | null = null;
  private debugSimHeld = false;
  private player: Phaser.GameObjects.Sprite | null = null;
  /** M9: the mount drawn under the rider while riding. */
  private mountSprite: Phaser.GameObjects.Sprite | null = null;
  private keys: MoveKeys | null = null;
  private scenery: Phaser.GameObjects.GameObject[] = [];
  // M8 QA: gate sign labels, with the world spot each one is drawn at by default.
  private signLabels: { text: Phaser.GameObjects.Text; baseX: number; baseY: number }[] = [];
  private propBaker: PropBaker | null = null;
  private actors = new Map<string, ActorView>();
  private shots = new Map<string, Phaser.GameObjects.Arc>();
  private drops = new Map<
    string,
    {
      gem: Phaser.GameObjects.Arc;
      beam: Phaser.GameObjects.Graphics;
      label: Phaser.GameObjects.Text;
    }
  >();
  private collision: Phaser.GameObjects.Graphics | null = null;
  private fx: Phaser.GameObjects.Graphics | null = null;
  private hitboxes: Phaser.GameObjects.Graphics | null = null;
  private shownZone = '';
  private collisionShown = false;
  private metrics: IsoMetrics = { tileWidth: 64, tileHeight: 32, columns: 1, rows: 1 };
  private rendered = { x: Number.NaN, y: Number.NaN };
  private shownFeedback = new Set<number>();
  private playerRadius = 0.28;
  private attackPulse = false;
  private capturesArmed = false;
  private herbs = new Map<string, Phaser.GameObjects.Sprite>();
  private giverMark: Phaser.GameObjects.Text | null = null;
  private shownHiddenOpen = false;
  /** Drawn directly, outside the baked prop layer. */
  private hiddenThreshold: Phaser.GameObjects.Graphics | null = null;
  /**
   * M10 fix: foreground trees south-east of the hidden entrance, drawn outside
   * the baked layer so they can fade while the player is at the entrance.
   * Their collision is unchanged.
   */
  private entranceForeground: Phaser.GameObjects.Sprite[] = [];
  private entranceSite: { x: number; y: number } | null = null;
  private mountDropView: {
    beam: Phaser.GameObjects.Graphics;
    label: Phaser.GameObjects.Text;
  } | null = null;
  private telegraphFx: Phaser.GameObjects.Graphics | null = null;
  private readonly onFocusIn = (event: FocusEvent): void => {
    this.syncKeyCapture(blocksGameplayInput(event.target) || anyPanelOpen());
  };
  private readonly onFocusOut = (event: FocusEvent): void => {
    this.syncKeyCapture(blocksGameplayInput(event.relatedTarget) || anyPanelOpen());
  };
  private readonly onCanvasPointerDown = (): void => {
    releaseFocus(document.activeElement, document.body);
  };

  constructor() {
    super('world');
  }

  preload(): void {
    for (const tile of tileset.tiles) {
      const fileName = tile.image.split('/').pop();
      if (!fileName) throw new Error(`tile ${tile.id} has no image`);
      this.load.image(`tile-${tile.id}`, tileUrl(fileName));
    }
    this.load.image('hero', tileUrl('hero.png'));
    for (const kind of ['wolf', 'boar', 'bandit', 'slime']) {
      this.load.image(kind, tileUrl(`${kind}.png`));
    }
    this.load.image('dungeon-boss', tileUrl('boss.png'));
    this.load.image('herb', tileUrl('herb.png'));
    this.load.image('mount', tileUrl('mount.png'));
  }

  init(): void {
    const simulation = this.game.registry.get('simulation');
    const tickHz = this.game.registry.get('tickHz');
    const playerRadius = this.game.registry.get('playerRadius');
    if (!(simulation instanceof Simulation)) throw new Error('missing simulation');
    if (typeof tickHz !== 'number') throw new Error('missing tick rate');
    if (typeof playerRadius === 'number') this.playerRadius = playerRadius;
    this.sim = simulation;
    this.clock = new FixedTickClock(tickHz);
  }

  create(): void {
    this.player = this.add.sprite(0, 0, 'hero');
    this.player.setOrigin(0.5, 1);
    this.player.setScale(1.25);
    this.mountSprite = this.add.sprite(0, 0, 'mount');
    this.mountSprite.setOrigin(0.5, 1);
    this.mountSprite.setScale(1.25);
    this.mountSprite.setVisible(false);
    this.collision = this.add.graphics();
    this.collision.setDepth(1_000_000);
    this.fx = this.add.graphics();
    this.fx.setDepth(1_000_001);
    this.hitboxes = this.add.graphics();
    this.hitboxes.setDepth(999_998);
    // Boss telegraphs sit on the floor: above ground tiles, below every actor.
    this.telegraphFx = this.add.graphics();
    this.telegraphFx.setDepth(0.5);
    // M8 QA PERF-1: static props are drawn from one baked layer (see propBaker.ts).
    this.propBaker =
      this.game.renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer
        ? new PropBaker(this)
        : null;
    const camera = this.cameras.main;
    camera.startFollow(this.player, true, 0.1, 0.1);
    camera.setZoom(1.8);
    camera.setAngle(0);
    camera.roundPixels = true;
    const keyboard = this.input.keyboard;
    if (keyboard) {
      const code = Phaser.Input.Keyboard.KeyCodes;
      this.keys = {
        up: keyboard.addKey(code.W),
        down: keyboard.addKey(code.S),
        left: keyboard.addKey(code.A),
        right: keyboard.addKey(code.D),
        melee: keyboard.addKey(code.ONE),
        magic: keyboard.addKey(code.TWO),
        ranged: keyboard.addKey(code.THREE),
        dodge: keyboard.addKey(code.SPACE),
        skillOne: keyboard.addKey(code.Q),
        skillTwo: keyboard.addKey(code.F),
        respawn: keyboard.addKey(code.R),
        god: keyboard.addKey(code.F7),
        kill: keyboard.addKey(code.F8),
        spawn: keyboard.addKey(code.F9),
      };
      this.armKeyCapture();
    }
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.leftButtonDown()) this.attackPulse = true;
    });
    const zoneId = this.sim?.getState().zoneId ?? 'town';
    this.presentZone(zoneId);
    this.placePlayer(1, true);
    document.addEventListener('focusin', this.onFocusIn);
    document.addEventListener('focusout', this.onFocusOut);
    // M9: M summons or dismisses the mount (proposed key).
    window.addEventListener('keydown', this.onMountKey);
    window.addEventListener('keydown', this.onHiddenKey);
    // Phaser cancels the canvas mousedown, so the browser never moves focus
    // off a debug field. Clicking the game releases it by hand.
    const canvas = this.game.canvas;
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown, true);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      canvas.removeEventListener('pointerdown', this.onCanvasPointerDown, true);
      document.removeEventListener('focusin', this.onFocusIn);
      document.removeEventListener('focusout', this.onFocusOut);
      window.removeEventListener('keydown', this.onMountKey);
      window.removeEventListener('keydown', this.onHiddenKey);
      setHiddenEntranceView(null);
      const target = globalThis as { __journeyAdvance?: unknown };
      delete target.__journeyAdvance;
    });
    this.bindDebugAdvance();
    // M8 QA: after the camera has moved, nudge sign labels out from under the HUD.
    this.events.on(Phaser.Scenes.Events.PRE_RENDER, this.keepSignLabelsClearOfHud, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.events.off(Phaser.Scenes.Events.PRE_RENDER, this.keepSignLabelsClearOfHud, this);
    });
  }

  /**
   * M8 QA: on phone landscape the top-left status bars and skill buttons can
   * cover a gate sign label (for example when the player stands one tile east
   * of the sign), and a label can show through the gaps of the status bars.
   * Move such a label the shortest way out of the HUD rectangles, in screen
   * space, and put it back on its sign once it no longer overlaps. The label's
   * default spot is unchanged. Labels are now drawn as an overlay (depth
   * 999_996) so the baked prop layer on WebGL cannot cover a nudged label.
   */
  private keepSignLabelsClearOfHud(): void {
    if (this.signLabels.length === 0) return;
    const camera = this.cameras.main;
    const canvasRect = this.game.canvas.getBoundingClientRect();
    if (canvasRect.width === 0 || canvasRect.height === 0) return;
    const scaleX = canvasRect.width / this.game.canvas.width;
    const scaleY = canvasRect.height / this.game.canvas.height;
    const kx = camera.zoom * scaleX;
    const ky = camera.zoom * scaleY;
    const pad = 4;
    const hud: { left: number; top: number; right: number; bottom: number }[] = [];
    for (const selector of ['.hud', '.menu-button', '#caption']) {
      for (const el of Array.from(document.querySelectorAll(selector))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        hud.push({
          left: r.left - pad,
          top: r.top - pad,
          right: r.right + pad,
          bottom: r.bottom + pad,
        });
      }
    }
    const hits = (b: { left: number; top: number; right: number; bottom: number }) =>
      hud.some((h) => b.left < h.right && b.right > h.left && b.top < h.bottom && b.bottom > h.top);
    for (const { text, baseX, baseY } of this.signLabels) {
      const sx = canvasRect.left + (baseX - camera.worldView.x) * kx;
      const sy = canvasRect.top + (baseY - camera.worldView.y) * ky;
      const w = text.displayWidth * kx;
      const h = text.displayHeight * ky;
      const box = { left: sx - w / 2, top: sy - h, right: sx + w / 2, bottom: sy };
      let dx = 0;
      let dy = 0;
      if (hits(box)) {
        // Candidate moves: out past each HUD edge, and combinations of two.
        const xs = [0];
        const ys = [0];
        for (const r of hud) {
          xs.push(r.right - box.left, r.left - box.right);
          ys.push(r.bottom - box.top, r.top - box.bottom);
        }
        let best = Number.POSITIVE_INFINITY;
        const consider = (cx: number, cy: number) => {
          const moved = {
            left: box.left + cx,
            right: box.right + cx,
            top: box.top + cy,
            bottom: box.bottom + cy,
          };
          if (moved.left < canvasRect.left || moved.right > canvasRect.right) return;
          if (moved.top < canvasRect.top || moved.bottom > canvasRect.bottom) return;
          if (hits(moved)) return;
          const cost = Math.hypot(cx, cy);
          if (cost < best) {
            best = cost;
            dx = cx;
            dy = cy;
          }
        };
        for (const cx of xs) for (const cy of ys) consider(cx, cy);
      }
      text.setPosition(baseX + dx / kx, baseY + dy / ky);
    }
  }

  /** Lets e2e tests step the sim if the Phaser loop stalls (CI can freeze rAF). */
  private bindDebugAdvance(): void {
    const target = globalThis as {
      __journeyAdvance?: (x: number, y: number, steps?: number) => void;
      __journeyProbe?: boolean;
      location?: { search: string };
    };
    if (!simProbeEnabled(target.location?.search ?? '', target.__journeyProbe)) return;
    // Page coordinates of a world point, so tests can aim the mouse at a target.
    (target as { __journeyScreen?: unknown }).__journeyScreen = (x: number, y: number) => {
      const camera = this.cameras.main;
      const point = isoProject(x, y, this.metrics);
      const rect = this.game.canvas.getBoundingClientRect();
      const scaleX = rect.width / this.game.canvas.width;
      const scaleY = rect.height / this.game.canvas.height;
      return {
        x: rect.left + (point.x - camera.worldView.x) * camera.zoom * scaleX,
        y: rect.top + (point.y - camera.worldView.y) * camera.zoom * scaleY,
      };
    };
    target.__journeyAdvance = (x: number, y: number, steps = 1) => {
      const sim = this.sim;
      if (!sim) throw new Error('simulation is not ready');
      const count = Math.max(1, Math.min(20, Math.floor(steps)));
      for (let step = 0; step < count; step += 1) {
        sim.enqueue({ type: 'move', x, y });
        sim.tick();
      }
      const afterTick = this.game.registry.get('afterTick');
      if (typeof afterTick === 'function') afterTick();
      this.publishProbe(sim.getState());
    };
    (target as { __journeyHoldSim?: (hold: boolean) => void }).__journeyHoldSim = (hold) => {
      this.debugSimHeld = hold === true;
    };
  }

  override update(): void {
    const sim = this.sim;
    const clock = this.clock;
    if (!sim || !clock || !this.player) return;
    // A focused text field or any open panel (sheet, bag, drop confirm) pauses
    // gameplay keys and clicks, wherever focus happens to be.
    const typing = blocksGameplayInput(document.activeElement) || anyPanelOpen();
    this.syncKeyCapture(typing);
    const before = sim.getState();
    if (!typing) this.readCombatKeys(sim, before.vitals.alive);
    const direction = !typing && before.vitals.alive ? this.readMove() : { x: 0, y: 0 };
    sim.enqueue({ type: 'move', x: direction.x, y: direction.y });
    const clicked = this.attackPulse || this.input.activePointer.leftButtonDown();
    this.attackPulse = false;
    if (!typing && before.vitals.alive) {
      this.readAim(sim);
      if (clicked) sim.enqueue({ type: 'attack', style: before.vitals.style });
    }
    // Phaser's `delta` is smoothed: for 120 frames after start or a refocus it
    // is capped at 16.7 ms, and a frame over 200 ms is replaced by an old
    // sample. Below 60 fps that quietly runs the 20 Hz sim in slow motion (a
    // 17 fps page got 0.8 s of sim time per 2.9 s). Feed the clock the real
    // frame time; it already caps catch-up at MAX_CATCH_UP_STEPS per frame.
    // While an e2e test holds the sim (debug/probe mode only), frames read
    // input and enqueue it but do not tick: the test steps the sim itself with
    // __journeyAdvance, so short-lived effects are checked on the tick they
    // happen instead of racing the wall clock.
    // The in-game Menu pauses the sim the same way (in normal play too), so a
    // player who opens it mid-fight cannot be hit while unable to move. Frames
    // while paused never reach the clock, so no paused time is banked and no
    // catch-up burst runs when play resumes.
    const { alpha } =
      this.debugSimHeld || isPanelOpen('game-menu')
        ? { alpha: 1 }
        : clock.advance(this.game.loop.rawDelta, () => sim.tick());
    const state = sim.getState();
    const zoneChanged = state.zoneId !== this.shownZone;
    if (zoneChanged) this.presentZone(state.zoneId);
    else if (this.hiddenRulesZone(state.zoneId) && state.hiddenDungeonOpen !== this.shownHiddenOpen)
      this.presentZone(state.zoneId);
    this.syncMountDrop(state);
    setHiddenEntranceView(sim.hiddenEntranceView());
    const position = sim.interpolatePlayer(alpha);
    const jumped = Math.hypot(position.x - this.rendered.x, position.y - this.rendered.y) > 1.5;
    this.placePlayer(alpha, zoneChanged || jumped);
    this.frameHiddenEntrance(state, zoneChanged || jumped);
    this.paintPlayer(state);
    this.syncMonsters(state, alpha);
    this.propBaker?.setOwners(this.actors.values());
    this.syncShots(state, alpha);
    this.syncDrops(state);
    this.syncHerbs(state);
    this.paintTelegraphs(state);
    this.paintGiverMark(state);
    this.paintFx(state);
    const showCollision = getDebugState().showCollision;
    if (zoneChanged || showCollision !== this.collisionShown) {
      this.collisionShown = showCollision;
      this.drawCollision(sim.getMap(state.zoneId), showCollision);
    }
    this.paintHitboxes(state, getDebugState().showHitboxes);
    this.spawnFloaters(state);
    const vitals = state.vitals;
    patchHud({
      hp: vitals.hp,
      maxHp: vitals.maxHp,
      mana: Math.floor(vitals.mana),
      maxMana: vitals.maxMana,
      alive: vitals.alive,
      style: vitals.style,
      tick: state.tick,
      godMode: vitals.godMode,
      meleeReady: vitals.cooldownUntil.melee,
      magicReady: vitals.cooldownUntil.magic,
      rangedReady: vitals.cooldownUntil.ranged,
      dodgeReady: vitals.cooldownUntil.dodge,
      level: state.progress.level,
      xpIntoLevel: state.progress.xpIntoLevel,
      xpForNext: state.progress.xpForNext,
      atCap: state.progress.atCap,
      unspent: state.progress.unspent,
      stats: state.progress.stats,
      gearStats: state.gear.stats,
      critChanceBonus: state.gear.critChanceBonus,
      critMultiplierBonus: state.gear.critMultiplierBonus,
      lifesteal: state.gear.lifesteal,
      healOnKillBonus: state.gear.healOnKillBonus,
      moveSpeedMultiplier: state.gear.moveSpeedMultiplier,
      mountGrade: state.mountGrade,
      mountName: mountGradeDef(sim.getMountRules(), state.mountGrade)?.name ?? null,
      mountStats: mountBonusStats(sim.getMountRules(), state.mountGrade),
      mounted: state.mounted,
      mountBlockedHere:
        (sim.getMountRules()?.dungeonZoneIds.includes(state.zoneId) ?? false) &&
        sim.getMountRules()?.dungeon.allowSummonInside === false,
      currentSpeedMultiplier: sim.moveSpeedMultiplier(),
      capacity: state.lootCapacity,
      items: state.items.map((item) => ({
        instanceId: item.instanceId,
        name: item.name,
        slot: item.slot,
        rarity: item.rarity,
        color: item.color,
        lines: item.lines.map((line) => ({
          stat: line.stat,
          amount: line.amount,
          source: line.source,
        })),
        passive: item.passive ? passiveText(item.passive) : null,
        equipped: Object.values(state.equipment).includes(item.instanceId),
      })),
      notices: state.notices.map((notice) => ({
        id: notice.id,
        text: notice.text,
        rarity: notice.rarity,
      })),
      lootSig: lootSignature(state),
    });
    setQuestState(questView(sim, state));
    setClassState(classView(sim, state));
    const afterTick = this.game.registry.get('afterTick');
    if (typeof afterTick === 'function') afterTick();
    this.publishProbe(state);
    if (getDebugState().visible) {
      patchDebug({
        fps: Math.round(this.game.loop.actualFps),
        tick: state.tick,
        zoneId: state.zoneId,
        x: state.player.x,
        y: state.player.y,
        godMode: vitals.godMode,
      });
    }
  }

  private hiddenRulesZone(zoneId: string): boolean {
    return this.sim?.hiddenDungeonRules()?.entrance.fromZone === zoneId;
  }

  private presentZone(zoneId: string): void {
    const sim = this.sim;
    if (!sim) return;
    for (const sprite of this.scenery) sprite.destroy();
    this.scenery = [];
    this.hiddenThreshold?.destroy();
    this.hiddenThreshold = null;
    for (const sprite of this.entranceForeground) sprite.destroy();
    this.entranceForeground = [];
    this.entranceSite = null;
    for (const { text } of this.signLabels) text.destroy();
    this.signLabels = [];
    for (const herb of this.herbs.values()) herb.destroy();
    this.herbs.clear();
    this.giverMark = null;
    const map = sim.getMap(zoneId);
    this.metrics = {
      tileWidth: map.tileWidth,
      tileHeight: map.tileHeight,
      columns: map.width,
      rows: map.height,
    };
    for (const tile of map.ground) this.scenery.push(this.addTile(tile.x, tile.y, tile.tileId, 0));
    const hiddenState = sim.getState();
    this.shownHiddenOpen = hiddenState.hiddenDungeonOpen;
    const entrance =
      this.hiddenRulesZone(zoneId) && hiddenState.hiddenDungeonOpen
        ? map.markers.find((marker) => marker.kind === 'hidden-entrance')
        : undefined;
    const openArt = tileset.tiles.find((tile) => tile.image.endsWith('/hidden-open.png'));
    for (const tile of map.props) {
      const depth = footDepth(tile.x + 1, tile.y + 1, map.tileHeight);
      const opened =
        entrance &&
        openArt &&
        tile.x === entrance.properties.tileX &&
        tile.y === entrance.properties.tileY;
      const sprite = this.addTile(tile.x, tile.y, opened ? openArt.id : tile.tileId, depth);
      const art = artById.get(tile.tileId);
      if (
        this.hiddenRulesZone(zoneId) &&
        art &&
        /(tree|pine)[.]png$/.test(art.image) &&
        tile.x >= ENTRANCE_FOREGROUND.column &&
        tile.y >= ENTRANCE_FOREGROUND.row
      ) {
        this.entranceForeground.push(sprite);
      } else {
        this.scenery.push(sprite);
      }
    }
    if (this.hiddenRulesZone(zoneId)) {
      const site = map.markers.find((marker) => marker.kind === 'hidden-entrance');
      if (site) this.entranceSite = { x: site.x, y: site.y };
    }
    if (entrance) {
      const glow = this.add.graphics();
      glow.fillStyle(0x68e8cc, 0.55);
      glow.lineStyle(2, 0xb8ffe9, 0.95);
      const corners = [
        isoProject(33.3, 5, this.metrics),
        isoProject(35.7, 5, this.metrics),
        isoProject(35.7, 5.6, this.metrics),
        isoProject(33.3, 5.6, this.metrics),
      ];
      glow.fillPoints(corners, true);
      glow.strokePoints(corners, true);
      glow.setDepth(0.5);
      this.hiddenThreshold = glow;
    }
    const giver = sim.getQuestRules()?.giver;
    if (giver && giver.zoneId === zoneId) {
      const screen = isoProject(giver.x, giver.y, this.metrics);
      const depth = footDepth(giver.x, giver.y, map.tileHeight) + 2;
      const name = this.add.text(screen.x, screen.y - 58, giver.name, {
        fontFamily: 'Georgia, serif',
        fontSize: '14px',
        color: '#ffe7a3',
        stroke: '#1a1208',
        strokeThickness: 4,
      });
      name.setOrigin(0.5, 1);
      name.setDepth(depth);
      const mark = this.add.text(screen.x, screen.y - 76, '!', {
        fontFamily: 'Georgia, serif',
        fontSize: '24px',
        fontStyle: 'bold',
        color: '#ffd23f',
        stroke: '#1a1208',
        strokeThickness: 5,
      });
      mark.setOrigin(0.5, 1);
      mark.setDepth(depth);
      this.giverMark = mark;
      this.scenery.push(name, mark);
    }
    // M8 QA: gate signs name where each exit leads, so the two town east
    // gates (to the Wilds, to the overworld) are not mixed up.
    for (const marker of map.markers) {
      let label: unknown = marker.properties.label;
      let lx = marker.x;
      let ly = marker.y;
      if (marker.kind === 'hidden-entrance') {
        label = hiddenState.hiddenDungeonOpen ? 'Whispering Hollow' : 'Sealed stone';
        lx = Number(marker.properties.tileX) + 0.5;
        ly = Number(marker.properties.tileY) + 1.1;
      } else if (marker.kind !== 'sign' && marker.kind !== 'hidden-clue') continue;
      if (typeof label !== 'string' || label === '') continue;
      const screen = isoProject(lx, ly, this.metrics);
      const sign = this.add.text(
        screen.x,
        screen.y -
          (marker.kind === 'hidden-entrance' ? 100 : marker.kind === 'hidden-clue' ? 48 : 10),
        label,
        {
          fontFamily: 'Georgia, serif',
          fontSize: '13px',
          color: '#fff4d6',
          backgroundColor: '#5a3a1c',
          padding: { x: 5, y: 2 },
          stroke: '#1a1208',
          strokeThickness: 2,
        },
      );
      sign.setOrigin(0.5, 1);
      // M8 QA: sign labels are an overlay (above props and actors on both
      // renderers) and stay out of the baked prop layer, so their position can
      // be nudged each frame to keep them clear of the HUD.
      sign.setDepth(999_996);
      this.signLabels.push({ text: sign, baseX: sign.x, baseY: sign.y });
    }
    for (const marker of map.markers) {
      if (marker.kind !== 'monster-spawn') continue;
      const label = campLabel(marker.properties);
      if (!label) continue;
      const screen = isoProject(marker.x, marker.y, this.metrics);
      const text = this.add.text(screen.x, screen.y - 18, label, {
        fontFamily: 'Georgia, serif',
        fontSize: '15px',
        color: '#ffe7a3',
        stroke: '#1a1208',
        strokeThickness: 4,
      });
      text.setOrigin(0.5, 1);
      text.setDepth(footDepth(marker.x, marker.y, map.tileHeight) + 2);
      this.scenery.push(text);
    }
    const bounds = cameraWorldBounds(this.metrics);
    const camera = this.cameras.main;
    camera.setBounds(bounds.x, bounds.y, bounds.width, bounds.height);
    camera.setBackgroundColor(ZONE_CLEAR[zoneId] ?? '#3d8a48');
    if (this.propBaker?.enabled) this.propBaker.setZone(zoneId, this.scenery);
    this.shownZone = zoneId;
    this.collisionShown = false;
    const caption = document.querySelector('#caption');
    if (caption) caption.textContent = ZONE_CAPTION[zoneId] ?? zoneId;
  }

  private addTile(
    column: number,
    row: number,
    tileId: number,
    depth: number,
  ): Phaser.GameObjects.Sprite {
    const art = artById.get(tileId);
    if (!art) throw new Error(`missing art for tile ${tileId}`);
    const foot = isoProject(column + 1, row + 1, this.metrics);
    const sprite = this.add.sprite(foot.x, foot.y, `tile-${tileId}`);
    sprite.setOrigin(art.originX, art.originY);
    sprite.setDepth(depth);
    return sprite;
  }

  /**
   * M10 fix: from the south side of the hollow, phone landscape cut off the top
   * of the stone and phone portrait cut off its right side, and the foreground
   * trees covered the lower edge. While the player is near the entrance, shift
   * the camera toward the stone so the stone and its label fit, and fade the
   * foreground trees. Only the view changes; positions and collision do not.
   */
  private frameHiddenEntrance(state: WorldState, snap: boolean): void {
    const camera = this.cameras.main;
    const site = this.entranceSite;
    const near =
      !!site &&
      state.vitals.alive &&
      Math.hypot(state.player.x - site.x, state.player.y - site.y) <= ENTRANCE_FRAME_RADIUS;
    for (const tree of this.entranceForeground) {
      tree.setAlpha(near ? ENTRANCE_FOREGROUND_ALPHA : 1);
    }
    let offsetX = 0;
    let offsetY = 0;
    if (near && site) {
      const zoom = camera.zoom;
      const viewW = camera.width / zoom;
      const viewH = camera.height / zoom;
      const player = isoProject(state.player.x, state.player.y, this.metrics);
      // Stone sprite: 120x112, foot at the tile's bottom corner. Label sits above it.
      const foot = isoProject(site.x, site.y, this.metrics);
      const left = foot.x - 60 - 8;
      const right = foot.x + 60 + 8;
      const top = foot.y - 150;
      const bottom = Math.max(foot.y, player.y) + 8;
      const playerLeft = player.x - 28;
      const playerRight = player.x + 28;
      const playerTop = player.y - 90;
      let cx = player.x;
      let cy = player.y;
      if (right - left <= viewW) {
        if (cx + viewW / 2 < right) cx = right - viewW / 2;
        if (cx - viewW / 2 > left) cx = left + viewW / 2;
        // Keep the player on screen if both fit.
        if (playerRight - playerLeft <= viewW) {
          if (cx - viewW / 2 > playerLeft) cx = playerLeft + viewW / 2;
          if (cx + viewW / 2 < playerRight) cx = playerRight - viewW / 2;
        }
      }
      if (bottom - top <= viewH) {
        if (cy - viewH / 2 > top) cy = top + viewH / 2;
        if (cy + viewH / 2 < bottom) cy = bottom - viewH / 2;
        if (player.y - playerTop <= viewH) {
          if (cy + viewH / 2 < player.y + 8) cy = player.y + 8 - viewH / 2;
          if (cy - viewH / 2 > playerTop) cy = playerTop + viewH / 2;
        }
      }
      offsetX = player.x - cx;
      offsetY = player.y - cy;
    }
    const current = camera.followOffset;
    if (snap) {
      current.set(offsetX, offsetY);
      return;
    }
    current.set(current.x + (offsetX - current.x) * 0.15, current.y + (offsetY - current.y) * 0.15);
  }

  private placePlayer(alpha: number, snapCamera: boolean): void {
    const sim = this.sim;
    const player = this.player;
    if (!sim || !player) return;
    const world = sim.interpolatePlayer(alpha);
    const screen = isoProject(world.x, world.y, this.metrics);
    const depth = footDepth(world.x, world.y, this.metrics.tileHeight);
    const riding = sim.getState().mounted;
    // M9: riding lifts the rider onto the mount drawn under them.
    player.setPosition(screen.x, screen.y - (riding ? MOUNT_RIDER_LIFT : 0));
    player.setDepth(depth + 0.5);
    const mount = this.mountSprite;
    if (mount) {
      mount.setVisible(riding);
      mount.setPosition(screen.x, screen.y);
      mount.setDepth(depth + 0.4);
    }
    this.rendered = world;
    this.cameras.main.setLerp(snapCamera ? 1 : 0.1, snapCamera ? 1 : 0.1);
    if (snapCamera) this.cameras.main.centerOn(screen.x, screen.y);
  }

  private paintPlayer(state: WorldState): void {
    const player = this.player;
    if (!player) return;
    const look = this.classLook(state);
    if (state.tick <= state.vitals.hurtUntil) player.setTint(0xff5a4a);
    else if (state.tick <= state.progress.levelUpUntil) player.setTint(0xffd56a);
    else if (look) player.setTint(mixColor(0xffffff, look.classColor, look.tint));
    else player.clearTint();
    player.setAlpha(state.tick < state.vitals.iframesUntil ? 0.55 : 1);
    this.mountSprite?.setAlpha(player.alpha);
  }

  /** Class cosmetics: tint toward the class colour, a rarity-coloured glow, and aura rings. */
  private classLook(state: WorldState): {
    classColor: number;
    rarityColor: number;
    tint: number;
    glow: number;
    aura: number;
  } | null {
    const sim = this.sim;
    const current = state.characterClass;
    const rules = sim?.getClassRules();
    if (!sim || !current || !rules) return null;
    const def = rules.classes.find((entry) => entry.id === current.id);
    const look = rules.looks[current.rarity];
    if (!def) return null;
    return {
      classColor: hexToNumber(def.color),
      rarityColor: hexToNumber(sim.rarityColors()[current.rarity] ?? '#ffffff'),
      tint: look.tint,
      glow: look.glow,
      aura: look.aura,
    };
  }

  private syncMonsters(state: WorldState, alpha: number): void {
    const sim = this.sim;
    if (!sim) return;
    const present = new Set<string>();
    for (const monster of state.monsters) {
      if (monster.zoneId !== state.zoneId) continue;
      present.add(monster.id);
      const view = this.actorView(monster);
      const world = sim.interpolateActor(monster.id, alpha) ?? monster;
      const screen = isoProject(world.x, world.y, this.metrics);
      const visible = monster.alive;
      view.sprite.setVisible(visible);
      view.bar.setVisible(visible);
      view.name.setVisible(visible);
      if (!visible) continue;
      view.sprite.setPosition(screen.x, screen.y);
      const depth = footDepth(world.x, world.y, this.metrics.tileHeight) + 0.4;
      view.sprite.setDepth(depth);
      if (monster.boss && monster.boss.roarUntil > state.tick) view.sprite.setTint(0xff7a2a);
      else if (monster.boss?.casting) view.sprite.setTint(0xffb15a);
      else if (monster.windupUntil > state.tick) view.sprite.setTint(0xffb15a);
      else if (state.tick <= monster.hurtUntil) view.sprite.setTint(0xff5a4a);
      else view.sprite.clearTint();
      const lift = monster.boss ? view.sprite.displayHeight + 6 : 62;
      view.name.setPosition(screen.x, screen.y - lift);
      view.name.setDepth(depth + 1);
      view.bar.setPosition(screen.x, screen.y - lift + 12);
      view.bar.setDepth(depth + 1);
      drawHpBar(view.bar, monster.hp, monster.maxHp);
    }
    for (const [id, view] of this.actors) {
      if (present.has(id)) continue;
      view.sprite.destroy();
      view.bar.destroy();
      view.name.destroy();
      this.actors.delete(id);
    }
  }

  private actorView(monster: MonsterActor): ActorView {
    const existing = this.actors.get(monster.id);
    if (existing) return existing;
    const sprite = this.add.sprite(0, 0, monster.kind);
    sprite.setOrigin(0.5, 1);
    if (monster.boss) sprite.setScale(1.3);
    const bar = this.add.graphics();
    const name = this.add
      .text(0, 0, monster.name, {
        fontFamily: 'Georgia, serif',
        fontSize: '13px',
        color: '#fff6e4',
        stroke: '#1a1208',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 1);
    const view = { sprite, bar, name };
    this.actors.set(monster.id, view);
    return view;
  }

  private syncShots(state: WorldState, alpha: number): void {
    const sim = this.sim;
    if (!sim) return;
    const present = new Set<string>();
    for (const shot of state.projectiles) {
      if (shot.zoneId !== state.zoneId) continue;
      present.add(shot.id);
      let view = this.shots.get(shot.id);
      if (!view) {
        const size = shot.skillId === 'fireball' ? 11 : shot.skillId ? 6 : 7;
        const color = shot.skillId
          ? (SKILL_COLOR[shot.skillId] ?? 0xffffff)
          : shot.style === 'magic'
            ? 0x7eb6ff
            : 0xf0c14a;
        view = this.add.circle(0, 0, size, color);
        this.shots.set(shot.id, view);
      }
      const world = sim.interpolateActor(shot.id, alpha) ?? shot;
      const screen = isoProject(world.x, world.y, this.metrics);
      view.setPosition(screen.x, screen.y);
      view.setDepth(footDepth(world.x, world.y, this.metrics.tileHeight) + 0.6);
    }
    for (const [id, view] of this.shots) {
      if (present.has(id)) continue;
      view.destroy();
      this.shots.delete(id);
    }
  }

  private paintFx(state: WorldState): void {
    const graphics = this.fx;
    if (!graphics) return;
    graphics.clear();
    const swing = state.swing;
    if (swing && swing.untilTick >= state.tick) {
      const color =
        swing.kind === 'magic' ? 0x7eb6ff : swing.kind === 'dodge' ? 0xd7e7ff : 0xffb089;
      strokeCircle(graphics, swing.x, swing.y, swing.radius, this.metrics, color, 0.85);
    }
    if (state.tick <= state.progress.levelUpUntil) {
      strokeCircle(
        graphics,
        state.player.x,
        state.player.y,
        this.playerRadius + 0.35,
        this.metrics,
        0xffd56a,
        0.95,
      );
    }
    const look = this.classLook(state);
    if (look && state.vitals.alive) {
      const pulse = 0.5 + 0.5 * Math.sin(state.tick / 5);
      if (look.glow > 0) {
        fillCircle(
          graphics,
          state.player.x,
          state.player.y,
          this.playerRadius + 0.12,
          this.metrics,
          look.rarityColor,
          0.12 + look.glow * 0.25 * pulse,
        );
      }
      for (let ring = 0; ring < look.aura; ring += 1) {
        strokeCircle(
          graphics,
          state.player.x,
          state.player.y,
          this.playerRadius + 0.3 + ring * 0.16 + pulse * 0.05,
          this.metrics,
          look.rarityColor,
          0.75 - ring * 0.18,
        );
      }
    }
    for (const fx of state.skillFx) {
      if (fx.zoneId !== state.zoneId) continue;
      const span = Math.max(1, fx.untilTick - fx.startTick);
      const left = Math.max(0, Math.min(1, (fx.untilTick - state.tick) / span));
      const color = SKILL_COLOR[fx.skillId] ?? 0xffffff;
      fillCircle(graphics, fx.x, fx.y, fx.radius, this.metrics, color, 0.12 + 0.25 * left);
      strokeCircle(graphics, fx.x, fx.y, fx.radius, this.metrics, color, 0.4 + 0.5 * left);
    }
    for (const effect of state.skillEffects) {
      if (effect.zoneId !== state.zoneId || effect.followPlayer) continue;
      const color = SKILL_COLOR[effect.skillId] ?? 0xffffff;
      strokeCircle(graphics, effect.x, effect.y, effect.radius, this.metrics, color, 0.9);
    }
    for (const monster of state.monsters) {
      if (!monster.alive || monster.zoneId !== state.zoneId) continue;
      const stunned =
        state.tick < (monster.boss ? monster.boss.stunnedUntil : (monster.stunnedUntil ?? 0));
      if (stunned) {
        strokeCircle(
          graphics,
          monster.x,
          monster.y,
          monster.bodyRadius + 0.15,
          this.metrics,
          0xfff07a,
          0.95,
        );
      }
      if (state.tick < (monster.slowUntil ?? 0)) {
        strokeCircle(
          graphics,
          monster.x,
          monster.y,
          monster.bodyRadius + 0.08,
          this.metrics,
          0x9fe4ff,
          0.95,
        );
      }
    }
    for (const monster of state.monsters) {
      if (!monster.alive || monster.zoneId !== state.zoneId || monster.windupUntil <= state.tick) {
        continue;
      }
      strokeCircle(
        graphics,
        monster.x,
        monster.y,
        monster.attackRange,
        this.metrics,
        0xff5a3c,
        0.95,
      );
    }
  }

  private paintHitboxes(state: WorldState, show: boolean): void {
    const graphics = this.hitboxes;
    if (!graphics) return;
    graphics.clear();
    graphics.setVisible(show);
    if (!show) return;
    strokeCircle(
      graphics,
      state.player.x,
      state.player.y,
      this.playerRadius,
      this.metrics,
      0x9be7a0,
      0.9,
    );
    for (const monster of state.monsters) {
      if (!monster.alive || monster.zoneId !== state.zoneId) continue;
      strokeCircle(graphics, monster.x, monster.y, monster.bodyRadius, this.metrics, 0xff5a3c, 0.9);
      strokeCircle(
        graphics,
        monster.x,
        monster.y,
        monster.aggroRadius,
        this.metrics,
        0xf0c14a,
        0.35,
      );
      strokeCircle(
        graphics,
        monster.x,
        monster.y,
        monster.attackRange,
        this.metrics,
        0xff8a6a,
        0.55,
      );
    }
    for (const shot of state.projectiles) {
      if (shot.zoneId !== state.zoneId) continue;
      strokeCircle(graphics, shot.x, shot.y, shot.radius, this.metrics, 0xffffff, 0.8);
    }
  }

  private spawnFloaters(state: WorldState): void {
    const live = new Set(state.feedback.map((event) => event.id));
    for (const id of this.shownFeedback) {
      if (!live.has(id)) this.shownFeedback.delete(id);
    }
    for (const event of state.feedback) {
      if (this.shownFeedback.has(event.id) || event.zoneId !== state.zoneId) continue;
      this.shownFeedback.add(event.id);
      this.floater(event);
    }
  }

  private floater(event: CombatFeedback): void {
    const screen = isoProject(event.x, event.y, this.metrics);
    const levelUp = event.kind === 'level-up';
    const label = levelUp ? `Level ${event.amount}` : String(event.amount);
    const text = this.add.text(screen.x, screen.y - (levelUp ? 64 : 24), label, {
      fontFamily: 'Georgia, serif',
      fontSize: levelUp ? '28px' : event.crit ? '22px' : '16px',
      color:
        event.kind === 'level-up'
          ? '#ffe08a'
          : event.kind === 'heal'
            ? '#9be7a0'
            : event.crit
              ? '#ffd56a'
              : '#ffd0c8',
      stroke: '#1a120c',
      strokeThickness: 3,
    });
    text.setOrigin(0.5, 1);
    text.setDepth(1_000_002);
    this.tweens.add({
      targets: text,
      y: text.y - (levelUp ? 18 : 28),
      alpha: 0,
      duration: levelUp ? 1400 : 700,
      onComplete: () => text.destroy(),
    });
  }

  private drawCollision(map: ZoneMap, show: boolean): void {
    const graphics = this.collision;
    if (!graphics) return;
    graphics.clear();
    graphics.setVisible(show);
    if (!show) return;
    graphics.fillStyle(0xff5a3c, 0.22);
    graphics.lineStyle(2, 0xffd0c4, 0.95);
    for (const blocker of map.blockers) {
      const points = shapeOutline(blocker).map((point) =>
        isoProject(point.x, point.y, this.metrics),
      );
      const first = points[0];
      if (!first) continue;
      graphics.beginPath();
      graphics.moveTo(first.x, first.y);
      for (const point of points.slice(1)) graphics.lineTo(point.x, point.y);
      graphics.closePath();
      graphics.fillPath();
      graphics.strokePath();
    }
  }

  private readMove(): { x: number; y: number } {
    const keys = this.keys;
    if (!keys) return { x: 0, y: 0 };
    let x = 0;
    let y = 0;
    if (keys.up.isDown) {
      x -= 1;
      y -= 1;
    }
    if (keys.down.isDown) {
      x += 1;
      y += 1;
    }
    if (keys.left.isDown) {
      x -= 1;
      y += 1;
    }
    if (keys.right.isDown) {
      x += 1;
      y -= 1;
    }
    return { x, y };
  }

  private readAim(sim: Simulation): void {
    const pointer = this.input.activePointer;
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const tile = pixelToTile(world.x, world.y, this.metrics);
    if (!Number.isFinite(tile.x) || !Number.isFinite(tile.y)) return;
    sim.enqueue({ type: 'aim', x: tile.x, y: tile.y });
  }

  private readCombatKeys(sim: Simulation, alive: boolean): void {
    const keys = this.keys;
    if (!keys) return;
    const just = Phaser.Input.Keyboard.JustDown;
    if (alive) {
      const style = justDownStyle(keys);
      if (style) sim.enqueue({ type: 'set-style', style });
      if (keys.dodge.isDown) sim.enqueue({ type: 'dodge' });
    }
    const now = sim.getState();
    const classed = now.characterClass !== null;
    if (alive && classed) {
      // Held keys retry every frame; the skill's own cooldown limits the casts.
      if (keys.skillOne.isDown) sim.enqueue({ type: 'use-skill', slot: 0 });
      if (keys.skillTwo.isDown) sim.enqueue({ type: 'use-skill', slot: 1 });
    }
    const rDown = just(keys.respawn);
    if (alive && classed && rDown) sim.enqueue({ type: 'use-skill', slot: 2 });
    const commands = commandsForHotkeys({
      debugEnabled: getDebugState().visible,
      alive,
      skillOnR: classed,
      godMode: now.vitals.godMode,
      edges: {
        god: just(keys.god),
        kill: just(keys.kill),
        spawn: just(keys.spawn),
        respawn: rDown,
      },
    });
    for (const command of commands) {
      if (command === 'respawn') sim.enqueue({ type: 'respawn' });
      else if (command === 'god-on') sim.enqueue({ type: 'set-god-mode', enabled: true });
      else if (command === 'god-off') sim.enqueue({ type: 'set-god-mode', enabled: false });
      else if (command === 'kill-all') sim.enqueue({ type: 'kill-all' });
      else this.spawnEach(sim);
    }
  }

  private spawnEach(sim: Simulation): void {
    const ids = this.game.registry.get('monsterIds');
    if (!Array.isArray(ids)) return;
    for (const id of ids) {
      if (typeof id === 'string') sim.enqueue({ type: 'spawn-monster', monsterId: id });
    }
  }

  /** Sim tick and position for tests. Published only for ?debug=1 or a test flag. */
  private publishProbe(state: WorldState): void {
    const target = globalThis as {
      __journey?: Record<string, unknown>;
      __journeyProbe?: boolean;
      location?: { search: string };
    };
    const enabled = simProbeEnabled(target.location?.search ?? '', target.__journeyProbe);
    if (!enabled) {
      delete target.__journey;
      return;
    }
    const worn = new Set(Object.values(state.equipment).filter((id) => id !== null));
    target.__journey = {
      tick: state.tick,
      x: state.player.x,
      y: state.player.y,
      hp: state.vitals.hp,
      maxHp: state.vitals.maxHp,
      bag: state.items
        .filter((item) => !worn.has(item.instanceId))
        .map((item) => ({
          instanceId: item.instanceId,
          name: item.name,
          rarity: item.rarity,
          slot: item.slot,
        })),
      equipment: { ...state.equipment },
      ground: state.ground
        .filter((drop) => drop.zoneId === state.zoneId)
        .map((drop) => ({
          instanceId: drop.item.instanceId,
          name: drop.item.name,
          rarity: drop.item.rarity,
          x: drop.x,
          y: drop.y,
          label: drop.showLabel,
        })),
      notices: state.notices.map((notice) => notice.text),
      zoneId: state.zoneId,
      alive: state.vitals.alive,
      level: state.progress.level,
      xp: state.vitals.xp,
      gold: state.gold,
      nearQuestGiver: state.nearQuestGiver,
      quests: state.quests.map((quest) => ({ ...quest })),
      world: { ...state.world },
      herbs: state.herbs
        .filter((herb) => herb.zoneId === state.zoneId)
        .map((herb) => ({ id: herb.id, x: herb.x, y: herb.y, ready: herb.readyAt <= state.tick })),
      telegraphs: state.telegraphs.map((telegraph) => ({
        attack: telegraph.attack,
        x: telegraph.x,
        y: telegraph.y,
        radius: telegraph.radius,
        landTick: telegraph.landTick,
      })),
      boss: bossProbe(state),
      mountGrade: state.mountGrade,
      mounted: state.mounted,
      hiddenDungeonOpen: state.hiddenDungeonOpen,
      mountDropEffect: state.mountDropEffect ? { ...state.mountDropEffect } : null,
      monsterDefence: Object.fromEntries(
        state.monsters
          .filter((monster) => monster.zoneId === state.zoneId)
          .map((monster) => [monster.id, monster.defence]),
      ),
      moveSpeedMultiplier: this.sim?.moveSpeedMultiplier() ?? 1,
      monsterDamage: Object.fromEntries(
        state.monsters
          .filter((monster) => monster.zoneId === state.zoneId)
          .map((monster) => [monster.id, monster.damage]),
      ),
      characterClass: state.characterClass ? { ...state.characterClass } : null,
      classOffer: [...state.classOffer],
      classChoicePending: state.classChoicePending,
      lastSkill: state.lastSkill ? { ...state.lastSkill } : null,
      skills: (this.sim?.skillView() ?? []).map((slot) => ({
        id: slot.skill.id,
        unlocked: slot.unlocked,
        cooldownLeft: slot.cooldownLeft,
      })),
      skillEffects: state.skillEffects.length,
      skillShots: state.projectiles.filter((shot) => shot.skillId).length,
      iframesUntil: state.vitals.iframesUntil,
      mana: state.vitals.mana,
      maxMana: state.vitals.maxMana,
      skillRefused: state.skillRefused ? { ...state.skillRefused } : null,
      skillReadyAt: { ...state.vitals.skillReadyAt },
      monsters: state.monsters
        .filter((monster) => monster.zoneId === state.zoneId && monster.alive)
        .map((monster) => ({
          id: monster.id,
          kind: monster.kind,
          x: monster.x,
          y: monster.y,
          hp: monster.hp,
          maxHp: monster.maxHp,
          stunned:
            state.tick < (monster.boss ? monster.boss.stunnedUntil : (monster.stunnedUntil ?? 0)),
          slowed: state.tick < (monster.slowUntil ?? 0),
        })),
    };
  }

  private syncHerbs(state: WorldState): void {
    const gathering = state.quests.some(
      (quest) =>
        quest.status === 'active' &&
        this.sim?.getQuestRules()?.quests.find((def) => def.id === quest.id)?.kind === 'collect',
    );
    for (const herb of state.herbs) {
      if (herb.zoneId !== state.zoneId) continue;
      let sprite = this.herbs.get(herb.id);
      if (!sprite) {
        const screen = isoProject(herb.x, herb.y, this.metrics);
        sprite = this.add.sprite(screen.x, screen.y, 'herb');
        sprite.setOrigin(0.5, 0.85);
        sprite.setDepth(footDepth(herb.x, herb.y, this.metrics.tileHeight) + 0.2);
        this.herbs.set(herb.id, sprite);
      }
      const ready = herb.readyAt <= state.tick;
      sprite.setVisible(ready);
      // Bright and gently pulsing while the herb quest wants them, dimmer otherwise.
      const pulse = 1 + Math.sin(state.tick / 6) * 0.06;
      sprite.setScale(gathering ? 1.15 * pulse : 1);
      sprite.setAlpha(gathering ? 1 : 0.6);
    }
  }

  private paintTelegraphs(state: WorldState): void {
    const graphics = this.telegraphFx;
    if (!graphics) return;
    graphics.clear();
    for (const telegraph of state.telegraphs) {
      if (telegraph.zoneId !== state.zoneId) continue;
      const span = Math.max(1, telegraph.landTick - telegraph.startTick);
      const charge = Math.max(0, Math.min(1, (state.tick - telegraph.startTick) / span));
      // The charge lane is amber and the boulders ochre, so a rush reads as a
      // line and a volley as separate stones; everything else is red.
      const base =
        telegraph.attack === 'charge'
          ? 0xff7a1a
          : telegraph.attack === 'boulder'
            ? 0xd98a2b
            : 0xff3a2a;
      fillCircle(
        graphics,
        telegraph.x,
        telegraph.y,
        telegraph.radius,
        this.metrics,
        base,
        0.18 + charge * 0.42,
      );
      fillCircle(
        graphics,
        telegraph.x,
        telegraph.y,
        telegraph.radius * charge,
        this.metrics,
        0xffb15a,
        0.35,
      );
      strokeCircle(
        graphics,
        telegraph.x,
        telegraph.y,
        telegraph.radius,
        this.metrics,
        0xff5a3c,
        0.95,
      );
    }
  }

  private paintGiverMark(state: WorldState): void {
    const mark = this.giverMark;
    if (!mark) return;
    const ready = state.quests.some((quest) => quest.status === 'ready');
    const offered = state.quests.some((quest) => quest.status === 'available');
    mark.setText(ready ? '?' : '!');
    mark.setVisible(ready || offered);
  }

  private syncDrops(state: WorldState): void {
    const present = new Set<string>();
    for (const drop of state.ground) {
      if (drop.zoneId !== state.zoneId) continue;
      present.add(drop.id);
      let view = this.drops.get(drop.id);
      if (!view) {
        const gem = this.add.circle(0, 0, 7, drop.color, 1);
        gem.setStrokeStyle(2, 0x1a1208, 0.9);
        const beam = this.add.graphics();
        const label = this.add.text(0, 0, '', {
          fontFamily: 'Georgia, serif',
          fontSize: '14px',
          color: drop.item.color,
          stroke: '#1a1208',
          strokeThickness: 4,
        });
        label.setOrigin(0.5, 1);
        view = { gem, beam, label };
        this.drops.set(drop.id, view);
      }
      const screen = isoProject(drop.x, drop.y, this.metrics);
      const depth = footDepth(drop.x, drop.y, this.metrics.tileHeight) + 0.2;
      view.gem.setPosition(screen.x, screen.y);
      view.gem.setDepth(depth);
      view.gem.setFillStyle(drop.color, 1);
      view.beam.clear();
      view.beam.setVisible(drop.showLabel);
      view.label.setVisible(drop.showLabel);
      if (drop.showLabel) {
        const pulse = 0.45 + 0.35 * (0.5 + 0.5 * Math.sin(state.tick / 4));
        view.beam.fillStyle(drop.color, pulse);
        view.beam.fillRect(screen.x - 3, screen.y - 78, 6, 70);
        view.beam.setDepth(depth - 0.1);
        const titled = drop.item.rarity.charAt(0).toUpperCase() + drop.item.rarity.slice(1);
        const stack = (drop.id.charCodeAt(drop.id.length - 1) % 4) * 16;
        view.label.setText(`${titled} ${drop.item.name}`);
        view.label.setColor(drop.item.color);
        view.label.setPosition(screen.x, screen.y - 82 - stack);
        view.label.setDepth(depth + 1);
      }
    }
    for (const [id, view] of this.drops) {
      if (present.has(id)) continue;
      view.gem.destroy();
      view.beam.destroy();
      view.label.destroy();
      this.drops.delete(id);
    }
  }

  private syncMountDrop(state: WorldState): void {
    const sim = this.sim;
    const effect = state.mountDropEffect;
    const visible =
      !!sim && !!effect && effect.zoneId === state.zoneId && state.tick < effect.until;
    if (!visible || !sim || !effect) {
      this.mountDropView?.beam.setVisible(false);
      this.mountDropView?.label.setVisible(false);
      return;
    }
    if (!this.mountDropView) {
      const beam = this.add.graphics();
      const label = this.add.text(0, 0, '', {
        fontFamily: 'Georgia, serif',
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#ffffff',
        backgroundColor: '#101412',
        padding: { x: 5, y: 3 },
        stroke: '#1a1208',
        strokeThickness: 3,
      });
      label.setOrigin(0.5, 1);
      label.setDepth(999_997);
      beam.setDepth(999_995);
      this.mountDropView = { beam, label };
    }
    const color = hexToNumber(sim.rarityColors()[effect.grade] ?? '#ffffff');
    const name = mountGradeDef(sim.getMountRules(), effect.grade)?.name ?? effect.grade;
    const screen = isoProject(effect.x, effect.y, this.metrics);
    const { beam, label } = this.mountDropView;
    // M10 fix: a drop at the player's feet used to draw its beam and label over
    // the player. Draw the beam and its label beside the drop, to the screen
    // right and behind the actors, with the label just below the drop.
    const bx =
      screen.x +
      (this.scale.width < 500 ? MOUNT_DROP_BEAM_OFFSET_X : MOUNT_DROP_BEAM_OFFSET_X + 36);
    const by = screen.y + MOUNT_DROP_BEAM_OFFSET_Y;
    const foot = footDepth(effect.x, effect.y, this.metrics.tileHeight);
    beam.setDepth(foot - 0.2);
    label.setDepth(foot + 1.5);
    beam.setVisible(true);
    beam.clear();
    beam.fillStyle(color, 0.45);
    beam.fillRect(bx - 9, by - 70, 18, 70);
    beam.fillStyle(color, 0.8);
    beam.fillEllipse(bx, by, 38, 16);
    label.setText(name + ' mount drop');
    label.setColor('#' + color.toString(16).padStart(6, '0'));
    // Narrow portrait screens cannot fit the label beside the player, so it
    // goes just below the feet. Wider screens put it above the side beam.
    if (this.scale.width < 500) {
      label.setOrigin(0.5, 0);
      label.setPosition(screen.x, screen.y + MOUNT_DROP_LABEL_DROP);
    } else {
      label.setOrigin(0.5, 1);
      label.setPosition(bx, by - 76);
    }
    label.setVisible(true);
  }

  private readonly onHiddenKey = (event: KeyboardEvent): void => {
    if (event.code !== 'KeyE' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (blocksGameplayInput(event.target) || anyPanelOpen() || isPanelOpen('game-menu')) return;
    const view = this.sim?.hiddenEntranceView();
    if (!view?.nearEntrance || view.open) return;
    event.preventDefault();
    this.sim?.enqueue({ type: 'open-hidden-dungeon' });
  };

  private readonly onMountKey = (event: KeyboardEvent): void => {
    if (event.code !== 'KeyM' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (blocksGameplayInput(event.target) || anyPanelOpen() || isPanelOpen('game-menu')) return;
    this.sim?.enqueue({ type: 'toggle-mount' });
  };

  private armKeyCapture(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) return;
    const code = Phaser.Input.Keyboard.KeyCodes;
    keyboard.addCapture([
      code.W,
      code.A,
      code.S,
      code.D,
      code.ONE,
      code.TWO,
      code.THREE,
      code.SPACE,
      code.Q,
      code.F,
      code.R,
      code.F7,
      code.F8,
      code.F9,
    ]);
    keyboard.enableGlobalCapture();
    this.capturesArmed = true;
  }

  /** Let a focused text field receive the keys Phaser otherwise swallows. */
  private syncKeyCapture(typing: boolean): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) return;
    if (typing) {
      keyboard.disableGlobalCapture();
      keyboard.clearCaptures();
      this.capturesArmed = false;
      return;
    }
    if (!this.capturesArmed) this.armKeyCapture();
  }
}

function lootSignature(state: WorldState): string {
  const worn = Object.values(state.equipment).join(',');
  const ids = state.items.map((item) => item.instanceId).join(',');
  const notes = state.notices.map((notice) => notice.id).join(',');
  const gear = Object.values(state.gear.stats).join(',');
  return `${ids}|${worn}|${notes}|${gear}|${state.gear.critChanceBonus}|${state.gear.moveSpeedMultiplier}`;
}

function justDownStyle(keys: MoveKeys): AttackStyle | null {
  const just = Phaser.Input.Keyboard.JustDown;
  if (just(keys.melee)) return 'melee';
  if (just(keys.magic)) return 'magic';
  if (just(keys.ranged)) return 'ranged';
  return null;
}

function campLabel(properties: Readonly<Record<string, string | number | boolean>>): string | null {
  const label = properties.label;
  if (typeof label === 'string' && label !== '') return label;
  const monster = properties.monster;
  if (typeof monster === 'string') return CAMP_LABEL[monster] ?? null;
  return null;
}

function drawHpBar(graphics: Phaser.GameObjects.Graphics, hp: number, maxHp: number): void {
  const width = 36;
  const height = 5;
  const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
  graphics.clear();
  graphics.fillStyle(0x1a120c, 0.85);
  graphics.fillRect(-width / 2, 0, width, height);
  graphics.fillStyle(ratio > 0.35 ? 0x6fce73 : 0xd4544a, 1);
  graphics.fillRect(-width / 2, 0, width * ratio, height);
}

function bossProbe(state: WorldState): Record<string, unknown> | null {
  const boss = state.monsters.find((monster) => monster.boss);
  if (!boss?.boss) return null;
  return {
    id: boss.id,
    zoneId: boss.zoneId,
    x: boss.x,
    y: boss.y,
    hp: boss.hp,
    maxHp: boss.maxHp,
    alive: boss.alive,
    phase: boss.boss.phase,
    engaged: boss.boss.engaged,
    provoked: boss.boss.provoked,
    casting: boss.boss.casting,
  };
}

function questView(sim: Simulation, state: WorldState): Parameters<typeof setQuestState>[0] {
  const rules = sim.getQuestRules();
  const quests: QuestView[] = [];
  for (const def of rules?.quests ?? []) {
    const entry = state.quests.find((quest) => quest.id === def.id);
    if (!entry) continue;
    quests.push({
      id: def.id,
      kind: def.kind,
      category: def.category,
      oneTime: def.oneTime,
      requiresClassless: def.requiresClassless,
      ...(def.minLevel !== undefined ? { minLevel: def.minLevel } : {}),
      target: def.target,
      title: def.title,
      summary: def.summary,
      status: entry.status,
      progress: entry.progress,
      count: def.count,
      rewards: {
        xp: def.rewards.xp,
        gold: def.rewards.gold,
        item: def.rewards.item
          ? { slot: def.rewards.item.slot, rarity: def.rewards.item.rarity }
          : null,
        classChange: def.rewards.classChange,
        classChoice: def.rewards.classChoice,
        mount: def.rewards.mount ?? null,
      },
    });
  }
  const boss = state.monsters.find((monster) => monster.boss && monster.zoneId === state.zoneId);
  return {
    quests,
    giverName: rules?.giver.name ?? '',
    nearGiver: state.nearQuestGiver,
    gold: state.gold,
    bagFull: !sim.bagHasRoom(),
    classed: state.characterClass !== null || state.classChoicePending,
    level: state.progress.level,
    mountGrade: state.mountGrade,
    bossDefeated: state.world.bossDefeated,
    boss:
      boss?.boss && state.vitals.alive
        ? {
            name: boss.name,
            hp: Math.ceil(boss.hp),
            maxHp: boss.maxHp,
            phase: boss.boss.phase,
            alive: boss.alive,
            engaged: boss.boss.engaged,
          }
        : null,
  };
}

function fillCircle(
  graphics: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  radius: number,
  metrics: IsoMetrics,
  color: number,
  alpha: number,
): void {
  if (radius <= 0.01) return;
  const steps = 20;
  const points: Phaser.Math.Vector2[] = [];
  for (let index = 0; index < steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    const point = isoProject(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, metrics);
    points.push(new Phaser.Math.Vector2(point.x, point.y));
  }
  graphics.fillStyle(color, alpha);
  graphics.fillPoints(points, true);
}

function strokeCircle(
  graphics: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  radius: number,
  metrics: IsoMetrics,
  color: number,
  alpha: number,
): void {
  const steps = 14;
  graphics.lineStyle(2, color, alpha);
  graphics.beginPath();
  for (let index = 0; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    const point = isoProject(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, metrics);
    if (index === 0) graphics.moveTo(point.x, point.y);
    else graphics.lineTo(point.x, point.y);
  }
  graphics.strokePath();
}

// Player skills use gold, green, and blue/violet so they never read as the red enemy telegraphs.
const SKILL_COLOR: Record<string, number> = {
  cleave: 0xffd27a,
  'shield-bash': 0xfff07a,
  whirlwind: 0xffe08a,
  'multi-shot': 0xb6f06a,
  'roll-back': 0xd7e7ff,
  'arrow-rain': 0x8fe07a,
  fireball: 0xff7a1a,
  'frost-nova': 0x9fe4ff,
  meteor: 0xb48cff,
};

function hexToNumber(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

function mixColor(from: number, to: number, amount: number): number {
  const t = Math.max(0, Math.min(1, amount));
  const channel = (shift: number) => {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    return Math.round(a + (b - a) * t) << shift;
  };
  return channel(16) | channel(8) | channel(0);
}

function classView(sim: Simulation, state: WorldState): ClassState {
  const rules = sim.getClassRules();
  const current = state.characterClass;
  const def = current ? rules?.classes.find((entry) => entry.id === current.id) : undefined;
  const keys = ['Q', 'F', 'R'];
  return {
    classId: current?.id ?? null,
    className: def?.name ?? null,
    rarity: current?.rarity ?? null,
    rarityColor: current ? (sim.rarityColors()[current.rarity] ?? null) : null,
    classColor: def?.color ?? null,
    bonus: rules
      ? classBonusStats(current, rules)
      : { STR: 0, AGI: 0, INT: 0, VIT: 0, DEX: 0, LUK: 0 },
    skills: sim.skillView().map((slot) => ({
      id: slot.skill.id,
      name: slot.skill.name,
      key: keys[slot.slot] ?? '?',
      effect: slot.skill.effect,
      tier: slot.skill.tier,
      unlocked: slot.unlocked,
      cooldownLeft: slot.cooldownLeft,
      cooldownTicks: slot.cooldownTicks,
      manaCost: slot.skill.tuning.manaCost,
      affordable: state.vitals.mana + 1e-9 >= slot.skill.tuning.manaCost,
      refused:
        state.skillRefused !== null &&
        state.skillRefused.skillId === slot.skill.id &&
        state.tick - state.skillRefused.tick < 12,
    })),
    offer: [...state.classOffer],
    pending: state.classChoicePending,
    options: (rules?.classes ?? []).map((entry) => ({
      id: entry.id,
      name: entry.name,
      requirement: STAT_IDS.filter((id) => entry.thresholds[id] !== undefined)
        .map((id) => `${id} ${entry.thresholds[id] ?? 0}`)
        .join(' + '),
      skills: entry.skills.map((skill) => skill.name),
    })),
    extraUnlocked: state.extraSkillsUnlocked,
  };
}

/** M9: screen pixels (at sprite scale 1.25) the rider is lifted while mounted. */
const MOUNT_RIDER_LIFT = 26;
/**
 * M10 fix (proposed): trees and pines at or beyond this column and row in the
 * entrance zone stand in front of the hidden entrance from the south and fade
 * while the player is near it.
 */
const ENTRANCE_FOREGROUND = { column: 37, row: 6 };
const ENTRANCE_FOREGROUND_ALPHA = 0.3;
/** M10 fix: camera framing applies within this distance (tiles) of the entrance marker. */
const ENTRANCE_FRAME_RADIUS = 6;
/** M10 fix: mount-drop beam drawn beside the drop (screen px), behind the actors. */
const MOUNT_DROP_BEAM_OFFSET_X = 64;
const MOUNT_DROP_BEAM_OFFSET_Y = 6;
/** M10 fix: mount-drop label drawn just below the drop, under the player's feet. */
const MOUNT_DROP_LABEL_DROP = 14;
