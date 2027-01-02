import type { StageDef } from '../../game/stage';
import type { StageArt, SurfaceId, SurfaceSlot } from './contract';

const slot = (surface: SurfaceId, tint = '#ffffff'): SurfaceSlot => ({ surface, tint });

type Slots = Record<
  'wall' | 'wallAlt' | 'trim' | 'roof' | 'floorInside' | 'ground' | 'groundAlt' | 'road' | 'cover',
  SurfaceSlot
>;
function art(
  stageId: string, style: StageArt['style'], concept: string, slots: Slots,
  accent: string, litWindows: number, windowGlow: string,
): StageArt {
  return { stageId, style, concept, ...slots, accent, litWindows, windowGlow };
}

// 色は、完成予想図の面の色を、材質の画像の色で割って決めた
const ARTS: readonly StageArt[] = [
  art('kunren', 'concrete', '岩山の前の、砂っぽいコンクリートの軍の基地', {
    wall: slot('concrete', '#ede0cc'), wallAlt: slot('concrete_worn', '#e3d6c3'), trim: slot('metal_painted', '#787467'),
    roof: slot('corrugated', '#b0aa9b'), floorInside: slot('concrete_worn', '#d0c8b9'), ground: slot('concrete_worn', '#d9d0bf'),
    groundAlt: slot('dirt', '#efe6d4'), road: slot('asphalt', '#fcf3e6'), cover: slot('concrete', '#dbd2c1'),
  }, '#c98a2b', 0.12, '#ffdca8'),
  art('souko', 'industrial', '西日の当たる港の倉庫街。打ち放しと錆びた鉄骨', {
    wall: slot('concrete', '#e8dfd1'), wallAlt: slot('corrugated', '#c1b9a9'), trim: slot('metal_rust', '#e2d4c8'),
    roof: slot('corrugated', '#9c9992'), floorInside: slot('concrete_worn', '#c4beb5'), ground: slot('asphalt', '#ccd1d4'),
    groundAlt: slot('concrete_worn', '#c2bbb1'), road: slot('asphalt', '#d2d6dc'), cover: slot('corrugated', '#8a4632'),
  }, '#d98f2e', 0.2, '#ffca84'),
  art('nakaniwa', 'european', '石灰岩の宮殿の庭。植え込みと石橋', {
    wall: slot('stone_block', '#fff5e3'), wallAlt: slot('plaster', '#fdf2dd'), trim: slot('stone_block', '#f3e5ca'),
    roof: slot('roof_tile', '#d7c7b4'), floorInside: slot('floor_tile', '#fcf6e9'), ground: slot('pavement', '#efe2cb'),
    groundAlt: slot('grass', '#e5e0b3'), road: slot('cobble', '#f7ecd9'), cover: slot('stone_block', '#e7dbc6'),
  }, '#8f4a32', 0.12, '#ffd59a'),
  art('kairou', 'desert', '砂岩の神殿と列柱。夕方の砂の街', {
    wall: slot('stone_block', '#f8e8d2'), wallAlt: slot('plaster', '#dcc8ae'), trim: slot('stone_block', '#efdfc8'),
    roof: slot('plaster', '#c4a88a'), floorInside: slot('pavement', '#dcc8ae'), ground: slot('sand', '#efdcc0'),
    groundAlt: slot('pavement', '#dcc8ac'), road: slot('cobble', '#d8c6ac'), cover: slot('wood_plank', '#bda48a'),
  }, '#2f7d86', 0.1, '#ffb25c'),
  art('kouwan', 'concrete', '曇り空の軍港。濡れた舗装と巨大な造船所', {
    wall: slot('concrete', '#bbbec0'), wallAlt: slot('concrete_worn', '#c1c4c7'), trim: slot('metal_painted', '#676e74'),
    roof: slot('concrete_worn', '#8d9194'), floorInside: slot('concrete_worn', '#aaacad'), ground: slot('asphalt', '#e9edf1'),
    groundAlt: slot('pavement', '#b8bcbd'), road: slot('asphalt', '#c6cace'), cover: slot('metal_painted', '#636f76'),
  }, '#b2452e', 0.2, '#ffb261'),
  art('takadai', 'european', '潮の引いた海に立つ、茶色い石の修道院の町', {
    wall: slot('stone_block', '#c4bcb0'), wallAlt: slot('plaster', '#aea597'), trim: slot('wood_beam', '#94836f'),
    roof: slot('roof_slate', '#a3a09c'), floorInside: slot('wood_plank', '#ab9c8a'), ground: slot('cobble', '#b4afa7'),
    groundAlt: slot('dirt', '#a3ada8'), road: slot('cobble', '#a5a199'), cover: slot('stone_block', '#a9a195'),
  }, '#3f6b5c', 0.16, '#ffb060'),
  art('sakyuu', 'desert', '日干しの土壁が積み重なる砂の城', {
    wall: slot('plaster', '#d2b595'), wallAlt: slot('stone_block', '#f0d6b6'), trim: slot('wood_beam', '#b89c82'),
    roof: slot('plaster', '#c0a386'), floorInside: slot('pavement', '#d4c0a4'), ground: slot('sand', '#f0dccf'),
    groundAlt: slot('dirt', '#fff0e2'), road: slot('sand', '#dcc8b6'), cover: slot('wood_plank', '#b39a82'),
  }, '#8e3b2c', 0.16, '#ffa84f'),
  art('setsugen', 'alpine', '雪と氷の塔の町。石の階段と灯り', {
    wall: slot('stone_block', '#b9c1cd'), wallAlt: slot('wood_plank', '#998e88'), trim: slot('stone_block', '#969fac'),
    roof: slot('roof_slate', '#9ea7b1'), floorInside: slot('wood_plank', '#ab9d93'), ground: slot('snow', '#f6faff'),
    groundAlt: slot('snow', '#cfdbec'), road: slot('cobble', '#b6bdc6'), cover: slot('stone_block', '#a4adb9'),
  }, '#4fb6c9', 0.45, '#ffb469'),
  art('koushou', 'brick', '夕暮れの製鉄所。高炉の火と油で濡れた路面', {
    wall: slot('brick', '#ab9c94'), wallAlt: slot('corrugated', '#817c77'), trim: slot('metal_rust', '#c4b4aa'),
    roof: slot('corrugated', '#6c6967'), floorInside: slot('concrete_worn', '#9b9690'), ground: slot('concrete_worn', '#958f88'),
    groundAlt: slot('cobble', '#9c948c'), road: slot('asphalt', '#e8ded5'), cover: slot('metal_rust', '#d7c7bb'),
  }, '#e0902a', 0.5, '#ff9c48'),
  art('yoichi', 'japanese', '雨上がりの夜市。提灯と濡れた路面', {
    wall: slot('wood_plank', '#f2dfcd'), wallAlt: slot('plaster', '#cfc6bc'), trim: slot('wood_beam', '#b06a55'),
    roof: slot('roof_tile', '#9ca3af'), floorInside: slot('wood_plank', '#ad9a8c'), ground: slot('asphalt', '#b2bbcd'),
    groundAlt: slot('pavement', '#b0b3bc'), road: slot('asphalt', '#d7dae3'), cover: slot('wood_plank', '#938176'),
  }, '#e2432d', 0.93, '#ffa852'),
  art('okujou', 'concrete', '海の見える屋上の庭。明るい板と植え込み', {
    wall: slot('concrete', '#e1d9ce'), wallAlt: slot('metal_painted', '#9ba1a6'), trim: slot('wood_beam', '#cbac91'),
    roof: slot('concrete', '#b4b1ab'), floorInside: slot('wood_plank', '#e2c9b1'), ground: slot('pavement', '#cbcac9'),
    groundAlt: slot('grass', '#dbd9ab'), road: slot('concrete_worn', '#b7babb'), cover: slot('concrete', '#c7c0b5'),
  }, '#d77a3a', 0.35, '#ffc98e'),
  art('saisekiba', 'industrial', '白い石を切り出す山と、泥の道', {
    wall: slot('concrete_worn', '#f2f2ed'), wallAlt: slot('stone_block', '#f3f2ed'), trim: slot('metal_rust', '#cabbaf'),
    roof: slot('corrugated', '#a9a7a1'), floorInside: slot('concrete_worn', '#cac8c2'), ground: slot('gravel', '#efeadf'),
    groundAlt: slot('sand', '#dcd8d2'), road: slot('gravel', '#fffaf0'), cover: slot('stone_block', '#fffefa'),
  }, '#d6a327', 0.08, '#ffd59a'),
  art('chikurin', 'japanese', '竹林に隠れた、黒ずんだ木の城下', {
    wall: slot('wood_plank', '#b3a394'), wallAlt: slot('plaster', '#d6cfbd'), trim: slot('wood_beam', '#958678'),
    roof: slot('roof_tile', '#b5babd'), floorInside: slot('wood_plank', '#b2a08e'), ground: slot('grass', '#d0d2a6'),
    groundAlt: slot('dirt', '#a9a591'), road: slot('pavement', '#c0bbad'), cover: slot('stone_block', '#b2b0a3'),
  }, '#8c2f22', 0.22, '#ffb266'),
  art('tanada', 'japanese', '霧の山あいの棚田と城。苔むした石垣', {
    wall: slot('wood_plank', '#f0e6d4'), wallAlt: slot('plaster', '#ece6d9'), trim: slot('wood_beam', '#c4b5a4'),
    roof: slot('roof_tile', '#adb3b4'), floorInside: slot('wood_plank', '#baa793'), ground: slot('dirt', '#a8a79c'),
    groundAlt: slot('grass', '#d2d0a4'), road: slot('pavement', '#b4b2a4'), cover: slot('stone_block', '#b0afa0'),
  }, '#7a2f2a', 0.22, '#ffb469'),
  art('misaki', 'european', '嵐の岬の灯台と、濡れた灰青の石の町', {
    wall: slot('stone_block', '#c7ccd2'), wallAlt: slot('plaster', '#b7bbbb'), trim: slot('wood_beam', '#8e8782'),
    roof: slot('roof_slate', '#a0a8b0'), floorInside: slot('wood_plank', '#aea49c'), ground: slot('cobble', '#bcc0c5'),
    groundAlt: slot('rock', '#8b98a8'), road: slot('cobble', '#adb2b8'), cover: slot('wood_plank', '#9b958f'),
  }, '#2f5f86', 0.28, '#ffb86c'),
  art('haieki', 'brick', '青い夕闇に沈む廃駅。煤けた煉瓦と線路', {
    wall: slot('brick', '#afaaac'), wallAlt: slot('concrete_worn', '#969ba2'), trim: slot('metal_rust', '#a19a97'),
    roof: slot('roof_slate', '#8f959d'), floorInside: slot('floor_tile', '#bbbfc4'), ground: slot('gravel', '#8f979f'),
    groundAlt: slot('dirt', '#98a3b2'), road: slot('cobble', '#9fa3a9'), cover: slot('wood_plank', '#8f8781'),
  }, '#b06a3a', 0.3, '#ffb56c'),
  art('kyokoku', 'desert', '赤い岩の峡谷に彫られた石の水道橋', {
    wall: slot('stone_block', '#ecc8a4'), wallAlt: slot('rock', '#e2b496'), trim: slot('stone_block', '#d6b492'),
    roof: slot('roof_tile', '#cda890'), floorInside: slot('pavement', '#d2b89e'), ground: slot('dirt', '#e4d0bc'),
    groundAlt: slot('rock', '#d6b8a2'), road: slot('pavement', '#d8c6b2'), cover: slot('stone_block', '#ccac8c'),
  }, '#8d2f22', 0.24, '#ffa24c'),
  art('kohan', 'alpine', '雪山の湖畔。淡い石の天文台と秋の植え込み', {
    wall: slot('stone_block', '#e9ebf0'), wallAlt: slot('plaster', '#e3dfd7'), trim: slot('wood_beam', '#af9c8e'),
    roof: slot('roof_slate', '#b2b7c0'), floorInside: slot('wood_plank', '#c7b6a6'), ground: slot('pavement', '#cccac8'),
    groundAlt: slot('grass', '#dfd2a5'), road: slot('cobble', '#c4c3c4'), cover: slot('stone_block', '#c6c7ca'),
  }, '#a5502c', 0.35, '#ffc07c'),
  art('kuko', 'concrete', '雨上がりの空港。白い鋼板と水たまり', {
    wall: slot('metal_painted', '#f6f9fc'), wallAlt: slot('concrete', '#d8dbdc'), trim: slot('metal_painted', '#626a71'),
    roof: slot('metal_painted', '#c7ccd0'), floorInside: slot('floor_tile', '#fdfdfa'), ground: slot('asphalt', '#f6f9fd'),
    groundAlt: slot('grass', '#d4d0a6'), road: slot('asphalt', '#d9dde1'), cover: slot('metal_painted', '#9ea5ab'),
  }, '#d8a72c', 0.3, '#ffdcaa'),
  art('onsengai', 'japanese', '湯けむりの温泉街。黒い木造と灯り', {
    wall: slot('wood_plank', '#ddd5ca'), wallAlt: slot('plaster', '#dcd5c8'), trim: slot('wood_beam', '#b4ada4'),
    roof: slot('roof_tile', '#a0a7ac'), floorInside: slot('wood_plank', '#a79e94'), ground: slot('pavement', '#acaaa6'),
    groundAlt: slot('gravel', '#a8a49d'), road: slot('cobble', '#a9a6a2'), cover: slot('stone_block', '#a4a29d'),
  }, '#a8352a', 0.6, '#ffa24e'),
  art('renshujo', 'concrete', '雪山を背にした軍の演習場', {
    wall: slot('concrete', '#c0c3c6'), wallAlt: slot('wood_plank', '#bca491'), trim: slot('metal_painted', '#596064'),
    roof: slot('corrugated', '#808689'), floorInside: slot('concrete_worn', '#b3b5b5'), ground: slot('asphalt', '#f4f7f9'),
    groundAlt: slot('gravel', '#c6c6c3'), road: slot('asphalt', '#dde1e4'), cover: slot('metal_painted', '#656f5f'),
  }, '#c77a2a', 0.3, '#ffd9a4'),
  art('z01', 'ruin', '草に呑まれた廃都の役所と競技場', {
    wall: slot('concrete_worn', '#c5c8c2'), wallAlt: slot('brick', '#c6bbb4'), trim: slot('concrete', '#aaaca7'),
    roof: slot('concrete_worn', '#91938e'), floorInside: slot('concrete_worn', '#a1a29d'), ground: slot('asphalt', '#e8eae6'),
    groundAlt: slot('grass', '#c9c69c'), road: slot('asphalt', '#cfd2ce'), cover: slot('concrete_worn', '#b0b3ad'),
  }, '#9c4a2c', 0.1, '#ffb566'),
  art('z02', 'brick', '夕焼けの、崩れた煉瓦の闘技場', {
    wall: slot('brick', '#ead5c8'), wallAlt: slot('stone_block', '#e4c9b0'), trim: slot('metal_rust', '#cfbcae'),
    roof: slot('roof_slate', '#9e938c'), floorInside: slot('concrete_worn', '#b0a69d'), ground: slot('cobble', '#c0b3a9'),
    groundAlt: slot('concrete_worn', '#8f8b88'), road: slot('asphalt', '#e2e0de'), cover: slot('brick', '#ccb8ab'),
  }, '#a8401f', 0.2, '#ff9c4c'),
  art('z03', 'ruin', '雨の港に朽ちた船。錆と灰色のコンクリート', {
    wall: slot('concrete_worn', '#adb2b4'), wallAlt: slot('metal_rust', '#beb3ad'), trim: slot('wood_beam', '#847970'),
    roof: slot('corrugated', '#85898b'), floorInside: slot('wood_plank', '#9e948b'), ground: slot('concrete_worn', '#999ea1'),
    groundAlt: slot('gravel', '#999b9a'), road: slot('asphalt', '#dfe3e6'), cover: slot('wood_plank', '#9b9187'),
  }, '#c49a2e', 0.15, '#ffc067'),
  art('z04', 'european', '雨の夜の修道院の村。黒い石と吊り灯り', {
    wall: slot('stone_block', '#b2afab'), wallAlt: slot('plaster', '#a39e94'), trim: slot('wood_beam', '#7b6b5e'),
    roof: slot('roof_slate', '#97989b'), floorInside: slot('wood_plank', '#9d8f82'), ground: slot('cobble', '#acacab'),
    groundAlt: slot('dirt', '#a3aab3'), road: slot('cobble', '#9c9c9c'), cover: slot('stone_block', '#bba992'),
  }, '#5f7d6c', 0.32, '#ff9f48'),
  art('z05', 'infernal', '溶岩の流れる坑道の製錬所。黒い鉄と岩', {
    wall: slot('stone_block', '#8e8784'), wallAlt: slot('metal_rust', '#9e918b'), trim: slot('metal_plate', '#868082'),
    roof: slot('metal_plate', '#716c6d'), floorInside: slot('concrete_worn', '#86817e'), ground: slot('concrete_worn', '#7c7e82'),
    groundAlt: slot('rock', '#747a82'), road: slot('pavement', '#9f9996'), cover: slot('metal_plate', '#8d8587'),
  }, '#ff5a1e', 0.35, '#ff6a26'),
  art('z06', 'industrial', '凍りついた精肉市場。霜と白い冷凍庫', {
    wall: slot('concrete', '#cbd1d7'), wallAlt: slot('corrugated', '#bcc3c8'), trim: slot('metal_painted', '#636c73'),
    roof: slot('corrugated', '#9ca3a8'), floorInside: slot('concrete_worn', '#b6b9bb'), ground: slot('asphalt', '#f1f7fd'),
    groundAlt: slot('snow', '#e6edf4'), road: slot('concrete_worn', '#abb1b5'), cover: slot('metal_painted', '#c2c9cc'),
  }, '#8f1f1f', 0.18, '#ffca8e'),
  art('z07', 'concrete', '封鎖された病院と検問所。濡れた広場', {
    wall: slot('concrete_worn', '#c5c9cb'), wallAlt: slot('concrete', '#d0d3d3'), trim: slot('metal_painted', '#696b63'),
    roof: slot('concrete_worn', '#999a94'), floorInside: slot('floor_tile', '#e4e4de'), ground: slot('concrete_worn', '#a3a7a6'),
    groundAlt: slot('asphalt', '#e4e6e4'), road: slot('asphalt', '#d2d4d1'), cover: slot('metal_painted', '#6d735f'),
  }, '#c9992b', 0.2, '#ffeed6'),
  art('z08', 'ruin', '岩の空洞に残った地下街。暖かい灯り', {
    wall: slot('stone_block', '#aea69d'), wallAlt: slot('brick', '#b3a498'), trim: slot('metal_rust', '#b1a59e'),
    roof: slot('concrete_worn', '#827f7a'), floorInside: slot('pavement', '#a8a39c'), ground: slot('pavement', '#9e9a93'),
    groundAlt: slot('rock', '#938e8a'), road: slot('pavement', '#908c85'), cover: slot('stone_block', '#a0988f'),
  }, '#2f8f9a', 0.55, '#ffb462'),
  art('z09', 'ruin', '色あせた赤と青緑の、泥だらけの遊園地', {
    wall: slot('plaster', '#9c6d64'), wallAlt: slot('plaster', '#d5cfc5'), trim: slot('metal_rust', '#a6a6a6'),
    roof: slot('roof_slate', '#a38e8b'), floorInside: slot('wood_plank', '#afa59d'), ground: slot('dirt', '#b9bcc0'),
    groundAlt: slot('gravel', '#b1afac'), road: slot('pavement', '#b1afae'), cover: slot('metal_painted', '#879e9b'),
  }, '#b0392f', 0.12, '#ffbf78'),
  art('z10', 'infernal', '溶岩の滝が落ちる、黒い石の火口の街', {
    wall: slot('stone_block', '#9f9590'), wallAlt: slot('metal_rust', '#b09c93'), trim: slot('metal_plate', '#8d837e'),
    roof: slot('roof_slate', '#7e7978'), floorInside: slot('concrete_worn', '#908985'), ground: slot('pavement', '#807b78'),
    groundAlt: slot('rock', '#858185'), road: slot('pavement', '#a59f9b'), cover: slot('metal_rust', '#aa9a91'),
  }, '#ff6a22', 0.4, '#ff7630'),
];

const BY_ID = new Map(ARTS.map((entry) => [entry.stageId, entry]));

/** 生成ステージは、名前の中の地域(gen-<地域>-<番号>)から近い物を借りる */
const BIOME_ART: Readonly<Record<string, string>> = {
  urban: 'okujou', industrial: 'souko', desert: 'sakyuu', snow: 'setsugen',
  neon: 'yoichi', verdant: 'chikurin', harbor: 'kouwan', dusk: 'takadai',
};

export const STAGE_ART_IDS: readonly string[] = ARTS.map((entry) => entry.stageId);

export function stageArtFor(stage: Pick<StageDef, 'id'>): StageArt {
  const own = BY_ID.get(stage.id);
  if (own) return own;
  const biome = /^gen-([a-z]+)-/.exec(stage.id)?.[1] ?? '';
  return { ...BY_ID.get(BIOME_ART[biome] ?? 'souko')!, stageId: stage.id };
}
