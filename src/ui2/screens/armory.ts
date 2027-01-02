// 装備。左で選び、中央の台の上に現物を出し、右で能力と装着を見る
import '../armory.css';
import { saveProfile } from '../../core/profile';
import { ATTACHMENT_DEFS, ATTACHMENT_SLOTS, applyAttachments, type AttachmentSlot } from '../../game/attachments';
import {
  CAMO_IDS, CAMO_TIERS, CAMO_WEAPON_IDS, REWARD_CAMO_CHAPTER, TOKOYAMI_CAMO,
  applyCamoStats, camoName, camoProgress, equippedCamoFor, isCamoId, isCamoUnlocked, isKunaiCamoUnlocked,
  isRewardCamoId, kunaiCamoProgress, type CamoId,
} from '../../game/camo';
import { GRENADE_KINDS, GRENADE_SPECS, type GrenadeKind } from '../../game/grenades';
import { isUnlocked, levelFromXp, unlockLevelOf } from '../../game/progression';
import { PRIMARY_IDS, SECONDARY_IDS, WEAPON_DEFS, computeWeaponBars, type WeaponClass, type WeaponDef } from '../../game/weapons';
import { bar, esc, fmtInt, icon, mark, onPick } from '../kit';
import type { Profile, ScreenMount } from '../types';
import { camoPaint } from './camo-swatch';
import {
  BAR_AXES, CLASS_LABEL, CLASS_ORDER, GRENADE_LABEL, GRENADE_NOTE, attachmentChoices, classLabel, fireModeLabel, fitAttachments, isBladed, slotMap,
} from './weapon-info';

type Rack = 'primary' | 'secondary' | 'grenade';
/** 右の面に出す物。普段は能力と枠の一覧、枠を押すとその中身 */
type Page = 'main' | 'camo' | AttachmentSlot;

const RACKS: readonly (readonly [Rack, string])[] = [['primary', 'メイン武器'], ['secondary', 'サブ武器'], ['grenade', 'グレネード']];

const GRENADE_ART: Readonly<Record<GrenadeKind, string>> = {
  frag: '<path d="M30 34c-10 3-16 12-16 23 0 14 10 25 24 25s24-11 24-25c0-11-6-20-16-23"/><path d="M30 34v-9h16v9zM34 25l-3-8h17l12 24M14 52h48M14 64h48M38 34v48"/>',
  smoke: '<path d="M20 34h36v50H20zM20 48h36M20 56h36"/><path d="M30 34v-9h16v9M34 25l-3-8h17l12 22"/>',
  flash: '<path d="M22 32h32v52H22z"/><circle cx="31" cy="46" r="3.500"/><circle cx="45" cy="46" r="3.500"/><circle cx="31" cy="70" r="3.500"/><circle cx="45" cy="70" r="3.500"/><path d="M30 32v-8h16v8M34 24l-3-8h17l12 22"/>',
  incendiary: '<path d="M20 34h36v50H20z"/><path d="M38 76c-7 0-11-4-11-10 0-7 7-10 7-18 6 3 7 8 7 11 2-1 3-3 3-5 4 4 5 8 5 12 0 6-4 10-11 10z"/><path d="M30 34v-9h16v9M34 25l-3-8h17l12 22"/>',
};

const isKunai = (id: string): boolean => id === 'fists';
const takesCamo = (id: string): boolean => isKunai(id) || CAMO_WEAPON_IDS.includes(id);
/** 一覧に並べる迷彩の順 */
const camoList = (id: string): readonly CamoId[] =>
  isKunai(id) ? [...CAMO_TIERS.map((t) => t.id), TOKOYAMI_CAMO.id] : CAMO_IDS;

function camoOpen(camo: CamoId, weaponId: string, profile: Profile): boolean {
  return isKunai(weaponId)
    ? isKunaiCamoUnlocked(camo, profile.weaponStats['fists'])
    : isCamoUnlocked(camo, weaponId, profile.weaponStats, profile.unlockedRewardCamos);
}

/** 解放の条件と、今どこまで来たか */
function camoGoal(camo: CamoId, weaponId: string, profile: Profile): { text: string; ratio: number } {
  if (isRewardCamoId(camo)) return { text: `キャンペーン ${REWARD_CAMO_CHAPTER[camo]}`, ratio: 0 };
  const p = isKunai(weaponId)
    ? kunaiCamoProgress(camo, profile.weaponStats['fists'])
    : camoProgress(camo, weaponId, profile.weaponStats);
  return { text: `${p.label}\u3000${fmtInt(p.current)}/${fmtInt(p.target)}`, ratio: p.current / Math.max(1, p.target) };
}

/** 一覧の右上に出す到達の印。いちばん上の物だけ */
function bestCamo(weaponId: string, profile: Profile): CamoId | null {
  if (!takesCamo(weaponId)) return null;
  const order: readonly CamoId[] = isKunai(weaponId) ? ['tokoyami', 'gold'] : ['dark-matter', 'diamond', 'gold'];
  return order.find((c) => camoOpen(c, weaponId, profile)) ?? null;
}

export const mountArmory: ScreenMount = (host, root) => {
  const ac = new AbortController();
  const { signal } = ac;
  const { profile, loadout: sel, scene } = host;
  const level = levelFromXp(profile.xp).level;
  // 引き継いだ選択に未解放の物が残っていたら、初期の装備へ戻す
  if (!isUnlocked('weapon', sel.primaryId, level)) sel.primaryId = 'kaede-ar';
  if (!isUnlocked('weapon', sel.secondaryId, level)) sel.secondaryId = 'suzume';

  let rack: Rack = 'primary';
  let cls: WeaponClass = WEAPON_DEFS[sel.primaryId]?.class ?? 'ar';
  let page: Page = 'main';

  root.innerHTML =
    '<div class="m-safe m-armory"><div class="m-rackside"><nav class="m-steps">' +
    RACKS.map(([id, label]) => `<button type="button" class="m-step" data-rack="${id}">${label}</button>`).join('') +
    '</nav><div class="m-rackbody"><div class="m-classes"></div><div class="m-guns m-scroll" data-id="weapon-list"></div></div></div>' +
    '<div class="m-spin" aria-hidden="true"><canvas class="m-still"></canvas></div>' +
    '<section class="m-spec"><div class="m-specbody"></div></section>' +
    '<button type="button" class="m-go m-armory-go" data-id="armory-start">出撃</button></div>';
  const q = <T extends HTMLElement>(css: string): T => root.querySelector<T>(css)!;
  const list = q('[data-id="weapon-list"]');
  const spec = q('.m-specbody');

  const weaponId = (): string => (rack === 'secondary' ? sel.secondaryId : sel.primaryId);
  const baseDef = (): WeaponDef => WEAPON_DEFS[weaponId()] ?? WEAPON_DEFS['kaede-ar']!;
  const builtDef = (): WeaponDef => (rack === 'primary' ? applyAttachments(baseDef(), sel.attachments) : baseDef());

  const showOnBench = (): void => {
    if (rack === 'grenade') scene?.setBench({ grenade: sel.grenade });
    else scene?.setBench({ weaponId: weaponId(), attachments: rack === 'primary' ? [...sel.attachments] : [] });
    showStill();
  };
  // 3D が来るまで(来ない時も)選んだ銃を出しておく
  const still = q<HTMLCanvasElement>('.m-still');
  const showStill = (): void => {
    const id = rack === 'grenade' ? '' : weaponId();
    still.hidden = id === '';
    if (!scene || scene.shown || !id) return;
    void scene.sprites.get(id).then((pic) => {
      if (!pic || id !== weaponId()) return;
      still.width = pic.width;
      still.height = pic.height;
      still.getContext('2d')?.drawImage(pic, 0, 0);
    });
  };
  const ensureAttachmentGates = (): void => {
    sel.attachments = fitAttachments(sel.attachments, WEAPON_DEFS[sel.primaryId] ?? WEAPON_DEFS['kaede-ar']!, level);
    host.saveLoadout();
  };

  // ── 左 ──
  const gunCell = (id: string): string => {
    const def = WEAPON_DEFS[id]!;
    const open = isUnlocked('weapon', id, level);
    const best = open ? bestCamo(id, profile) : null;
    return (
      `<button type="button" class="m-gun" data-weapon="${id}"${open ? '' : ' disabled'}>` +
      `<span class="m-gunpic" data-pic="${id}"></span>` +
      (best ? `<span class="m-gun-best" style="background:${camoPaint(best)}" title="${esc(camoName(best))}"></span>` : '') +
      `<span class="m-gunname">${esc(def.name)}</span>` +
      (open ? '' : `<span class="m-gunlock">${icon('lock')}Lv ${unlockLevelOf('weapon', id)}</span>`) +
      '</button>'
    );
  };
  const renderList = (): void => {
    const classes = q('.m-classes');
    if (rack === 'grenade') {
      classes.hidden = true;
      list.innerHTML = GRENADE_KINDS.map(
        (k) =>
          `<button type="button" class="m-gun" data-grenade="${k}"><svg class="m-nadepic" viewBox="0 0 76 96" aria-hidden="true">${GRENADE_ART[k]}</svg>` +
          `<span class="m-gunname">${GRENADE_LABEL[k]}</span></button>`,
      ).join('');
      mark(list, 'grenade', sel.grenade);
    } else {
      classes.hidden = rack !== 'primary';
      const ids = rack === 'secondary' ? SECONDARY_IDS : PRIMARY_IDS.filter((id) => WEAPON_DEFS[id]?.class === cls);
      list.innerHTML = ids.map(gunCell).join('');
      mark(list, 'weapon', weaponId());
      mark(classes, 'class', cls);
      for (const slot of list.querySelectorAll<HTMLElement>('[data-pic]')) {
        void scene?.sprites.get(slot.dataset.pic ?? '').then((pic) => {
          if (pic && slot.isConnected) slot.replaceChildren(pic);
        });
      }
    }
    const at = list.querySelector<HTMLElement>('.selected') ?? list.querySelector<HTMLElement>('button:not(:disabled)');
    at?.setAttribute('data-autofocus', '');
    at?.scrollIntoView({ block: 'nearest' });
  };
  q('.m-classes').innerHTML = CLASS_ORDER.filter((c) => PRIMARY_IDS.some((id) => WEAPON_DEFS[id]?.class === c))
    .map((c) => `<button type="button" class="m-class" data-class="${c}">${CLASS_LABEL[c]}</button>`)
    .join('');

  // ── 右 ──
  const head = (title: string, sub: string): string => `<h1 class="m-specname">${esc(title)}</h1><p class="m-specsub">${esc(sub)}</p>`;
  const row = (attr: string, label: string, value: string, art = ''): string =>
    `<button type="button" class="m-fit" ${attr}><span class="m-fit-label">${label}</span><span class="m-fit-value">${art}${esc(value)}</span></button>`;

  const renderMain = (): void => {
    if (rack === 'grenade') {
      const g = GRENADE_SPECS[sel.grenade];
      spec.innerHTML = head(GRENADE_LABEL[sel.grenade], GRENADE_NOTE[sel.grenade]) + `<dl class="m-facts"><div><dt>所持</dt><dd>${g.carry}</dd></div></dl>`;
      return;
    }
    const base = baseDef();
    const def = builtDef();
    const camo = takesCamo(def.id) ? (equippedCamoFor(def.id, profile) ?? null) : null;
    const now = computeWeaponBars(camo ? applyCamoStats(def, camo) : def);
    const before = computeWeaponBars(base);
    const bars = BAR_AXES.map(([key, label]) => {
      const [a, b] = [Math.max(0, Math.min(10, before[key])), Math.max(0, Math.min(10, now[key]))];
      const change = Math.abs(a - b) < 0.05 ? '' : b > a ? ' up' : ' down';
      return (
        `<div class="m-stat${change}"><span>${label}</span><span class="m-statbar"><i style="transform:scaleX(${(Math.min(a, b) / 10).toFixed(3)})"></i>` +
        `<b style="left:${(Math.min(a, b) * 10).toFixed(1)}%;width:${(Math.abs(a - b) * 10).toFixed(1)}%"></b></span><span class="m-statnum">${Math.round(b * 10)}</span></div>`
      );
    }).join('');
    const shots = Math.max(1, Math.ceil(100 / Math.max(1, def.damage * def.pellets)));
    const fits = slotMap(sel.attachments);
    const slots =
      rack === 'primary' && !isBladed(def)
        ? ATTACHMENT_SLOTS.map(({ slot, label }) => row(`data-page="${slot}"`, label, ATTACHMENT_DEFS[fits[slot] ?? '']?.name ?? 'なし')).join('')
        : '';
    spec.innerHTML =
      head(def.name, `${classLabel(def)}\u3000${isBladed(def) ? '' : `${fireModeLabel(def)}\u3000`}${fmtInt(profile.weaponStats[def.id]?.kills ?? 0)}キル`) +
      `<div class="m-stats">${bars}</div>` +
      `<dl class="m-facts">${isBladed(def) ? '' : `<div><dt>装弾</dt><dd>${def.magazineSize}</dd></div>`}<div><dt>毎分</dt><dd>${def.rpm}</dd></div><div><dt>胴体</dt><dd>${shots}<small>${isBladed(def) ? '撃' : '発'}</small></dd></div></dl>` +
      `<div class="m-fits">${slots}` +
      (takesCamo(def.id)
        ? row('data-page="camo"', '迷彩', camo ? camoName(camo) : 'なし', camo ? `<i class="m-fit-camo" style="background:${camoPaint(camo)}"></i>` : '')
        : '') +
      '</div>';
  };

  const renderSlot = (slot: AttachmentSlot): void => {
    const on = slotMap(sel.attachments)[slot] ?? '';
    const label = ATTACHMENT_SLOTS.find((s) => s.slot === slot)?.label ?? '';
    const choices = attachmentChoices(slot, baseDef());
    spec.innerHTML =
      `<button type="button" class="m-specback" data-page="main">${icon('left')}${label}</button><div class="m-choices m-scroll">` +
      `<button type="button" class="m-choice" data-attachment=""><b>なし</b></button>` +
      choices
        .map((a) => {
          const open = isUnlocked('attachment', a.id, level);
          return (
            `<button type="button" class="m-choice" data-attachment="${a.id}"${open ? '' : ' disabled'}><b>${esc(a.name)}</b>` +
            (open
              ? `<span>${esc(a.pros)}${a.cons === 'なし' ? '' : `<em>${esc(a.cons)}</em>`}</span>`
              : `<span class="m-gunlock">${icon('lock')}Lv ${unlockLevelOf('attachment', a.id)}</span>`) +
            '</button>'
          );
        })
        .join('') +
      '</div>';
    mark(spec, 'attachment', on);
  };

  const renderCamo = (): void => {
    const id = weaponId();
    const saved = profile.selectedCamos[id];
    const on = saved && isCamoId(saved) ? saved : isKunai(id) && saved ? saved : '';
    const ids = camoList(id);
    const open = (c: CamoId): boolean => camoOpen(c, id, profile);
    spec.innerHTML =
      `<button type="button" class="m-specback" data-page="main">${icon('left')}迷彩<small>${ids.filter(open).length}/${ids.length}</small></button>` +
      '<div class="m-camos"><button type="button" class="m-camo m-camo-none" data-camo="" aria-label="なし"></button>' +
      ids
        .map(
          (c) =>
            `<button type="button" class="m-camo${open(c) ? '' : ' locked'}" data-camo="${c}"${open(c) ? '' : ' aria-disabled="true"'} aria-label="${esc(camoName(c))}"><i style="background:${camoPaint(c)}"></i>${open(c) ? '' : icon('lock')}</button>`,
        )
        .join('') +
      '</div><div class="m-camonote" aria-live="polite"></div>';
    mark(spec, 'camo', on);
    const note = spec.querySelector<HTMLElement>('.m-camonote')!;
    const describe = (c: string): void => {
      if (c === '') note.innerHTML = '<b>なし</b>';
      else if (open(c as CamoId)) note.innerHTML = `<b>${esc(camoName(c as CamoId))}</b>`;
      else {
        const goal = camoGoal(c as CamoId, id, profile);
        note.innerHTML = `<b>${esc(camoName(c as CamoId))}</b><span>${esc(goal.text)}</span>${bar(goal.ratio)}`;
      }
    };
    // 開いた時は、次に解放できる物の条件を出しておく
    describe(on || (ids.find((c) => !open(c)) ?? ''));
    const grid = spec.querySelector<HTMLElement>('.m-camos')!;
    const peek = (ev: Event): void => {
      const c = (ev.target as Element).closest<HTMLElement>('[data-camo]')?.dataset.camo;
      if (c !== undefined) describe(c);
    };
    grid.addEventListener('pointerover', peek);
    grid.addEventListener('focusin', peek);
  };

  const renderSpec = (focus = false, from: Page = 'main'): void => {
    if (page === 'main') renderMain();
    else if (page === 'camo') renderCamo();
    else renderSlot(page);
    if (!focus) return;
    const to =
      page === 'main' ? spec.querySelector<HTMLElement>(`[data-page="${from}"]`) : spec.querySelector<HTMLElement>('.selected');
    to?.focus({ preventScroll: true });
  };

  onPick(root, 'rack', (id) => {
    rack = id as Rack;
    page = 'main';
    mark(root, 'rack', rack);
    renderList();
    renderSpec();
    showOnBench();
  }, signal);
  onPick(root, 'class', (id) => {
    cls = id as WeaponClass;
    renderList();
  }, signal);
  onPick(list, 'weapon', (id) => {
    if (rack === 'secondary') sel.secondaryId = id;
    else {
      sel.primaryId = id;
      ensureAttachmentGates();
    }
    host.saveLoadout();
    page = 'main';
    mark(list, 'weapon', id);
    renderSpec();
    showOnBench();
  }, signal);
  onPick(list, 'grenade', (id) => {
    sel.grenade = id as GrenadeKind;
    host.saveLoadout();
    mark(list, 'grenade', id);
    renderSpec();
    showOnBench();
  }, signal);
  onPick(spec, 'page', (id) => {
    const from = page;
    page = id as Page;
    renderSpec(true, from);
  }, signal);
  onPick(spec, 'attachment', (id) => {
    const m = slotMap(sel.attachments);
    m[page as AttachmentSlot] = id || null;
    sel.attachments = Object.values(m).filter((x): x is string => x !== null);
    ensureAttachmentGates();
    const from = page;
    page = 'main';
    renderSpec(true, from);
    showOnBench();
  }, signal);
  onPick(spec, 'camo', (id) => {
    const gun = weaponId();
    if (id !== '' && !camoOpen(id as CamoId, gun, profile)) return;
    if (id === '') delete profile.selectedCamos[gun];
    else profile.selectedCamos[gun] = id;
    saveProfile(profile);
    mark(spec, 'camo', id);
    showOnBench();
  }, signal);
  q('[data-id="armory-start"]').addEventListener('click', () => {
    ensureAttachmentGates();
    host.deploy();
  }, { signal });

  // 台の上の銃を回す
  const grip = q('.m-spin');
  grip.addEventListener('pointerdown', (ev) => grip.setPointerCapture(ev.pointerId), { signal });
  grip.addEventListener('pointermove', (ev) => {
    if (grip.hasPointerCapture(ev.pointerId)) scene?.spin(ev.movementX, ev.movementY);
  }, { signal });

  ensureAttachmentGates();
  mark(root, 'rack', rack);
  renderList();
  renderSpec();
  showOnBench();

  return {
    dispose: () => ac.abort(),
    onBack() {
      if (page === 'main') return false;
      const from = page;
      page = 'main';
      renderSpec(true, from);
      return true;
    },
  };
};
