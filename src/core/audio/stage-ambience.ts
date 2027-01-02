// 31面それぞれの空気。bed は [名前, 音量]、point は [名前, 平均間隔(秒), 音量]。
import type { BedName, PointName } from './synth/ambience';

export interface StageAir {
  beds: readonly (readonly [BedName, number])[];
  points: readonly (readonly [PointName, number, number])[];
}

export const STAGE_AIR: Readonly<Record<string, StageAir>> = {
  kunren: { beds: [['wind', 0.6], ['machine', 0.18]], points: [['bird', 9, 0.5], ['clank', 17, 0.4], ['flag', 14, 0.5]] },
  souko: { beds: [['vent', 0.7], ['machine', 0.25]], points: [['chain', 11, 0.5], ['drip', 7, 0.5], ['beep', 23, 0.35], ['clank', 13, 0.5]] },
  nakaniwa: { beds: [['stream', 0.4], ['leaves', 0.45]], points: [['bird', 5, 0.7], ['chime', 21, 0.35], ['splash', 17, 0.3]] },
  kairou: { beds: [['hollow', 0.75]], points: [['chime', 12, 0.5], ['temple', 34, 0.45], ['bird', 16, 0.35], ['creak', 19, 0.3]] },
  kouwan: { beds: [['waves', 0.9], ['wind', 0.35]], points: [['gull', 6, 0.6], ['foghorn', 31, 0.4], ['creak', 10, 0.45], ['chain', 18, 0.35]] },
  takadai: { beds: [['howl', 0.65]], points: [['bell', 27, 0.45], ['flag', 8, 0.5], ['hawk', 19, 0.45]] },
  sakyuu: { beds: [['howl', 0.45], ['wind', 0.55]], points: [['hawk', 16, 0.5], ['rockfall', 33, 0.25], ['flag', 15, 0.35]] },
  setsugen: { beds: [['howl', 0.85]], points: [['icecrack', 13, 0.5], ['crow', 29, 0.3]] },
  koushou: { beds: [['machine', 0.85], ['rumble', 0.4]], points: [['hammer', 9, 0.5], ['steam', 7, 0.5], ['zap', 15, 0.4], ['clank', 8, 0.45]] },
  yoichi: { beds: [['crowd', 0.85], ['city', 0.35]], points: [['sizzle', 6, 0.5], ['chime', 16, 0.35], ['geta', 12, 0.4], ['horn', 29, 0.3]] },
  okujou: { beds: [['city', 0.75], ['wind', 0.5]], points: [['horn', 13, 0.45], ['siren', 37, 0.4], ['jet', 41, 0.35], ['flag', 17, 0.3]] },
  saisekiba: { beds: [['wind', 0.75]], points: [['rockfall', 11, 0.5], ['crow', 19, 0.4], ['hammer', 23, 0.35]] },
  chikurin: { beds: [['leaves', 0.85], ['insects', 0.2]], points: [['bamboo', 6, 0.55], ['uguisu', 13, 0.55], ['bird', 11, 0.4], ['creak', 21, 0.25]] },
  tanada: { beds: [['frogs', 0.6], ['stream', 0.35], ['insects', 0.3]], points: [['bird', 14, 0.4], ['splash', 19, 0.3], ['crow', 33, 0.3]] },
  misaki: { beds: [['waves', 1], ['howl', 0.35]], points: [['gull', 7, 0.55], ['foghorn', 29, 0.45], ['flag', 15, 0.35]] },
  haieki: { beds: [['hollow', 0.6], ['wind', 0.35]], points: [['creak', 8, 0.5], ['crow', 14, 0.45], ['drip', 9, 0.4], ['clank', 21, 0.35]] },
  kyokoku: { beds: [['hollow', 0.65], ['wind', 0.6], ['stream', 0.18]], points: [['hawk', 14, 0.55], ['rockfall', 17, 0.45]] },
  kohan: { beds: [['lapping', 0.75], ['leaves', 0.25]], points: [['bird', 8, 0.5], ['splash', 15, 0.35], ['owl', 31, 0.3]] },
  kuko: { beds: [['wind', 0.7], ['machine', 0.22]], points: [['jet', 17, 0.6], ['beep', 27, 0.4], ['static', 23, 0.25]] },
  onsengai: { beds: [['stream', 0.6], ['vent', 0.25]], points: [['steam', 8, 0.45], ['geta', 11, 0.45], ['chime', 15, 0.4], ['splash', 13, 0.3]] },
  z01: { beds: [['howl', 0.5], ['hollow', 0.4]], points: [['dog', 19, 0.5], ['crow', 13, 0.4], ['creak', 9, 0.5], ['bell', 43, 0.3]] },
  z02: { beds: [['fire', 0.85], ['rumble', 0.35]], points: [['siren', 31, 0.35], ['thunder', 17, 0.4], ['creak', 13, 0.35]] },
  z03: { beds: [['waves', 0.7], ['hollow', 0.4]], points: [['foghorn', 21, 0.55], ['creak', 9, 0.5], ['gull', 27, 0.25], ['chain', 15, 0.4]] },
  z04: { beds: [['howl', 0.65]], points: [['temple', 29, 0.5], ['rockfall', 15, 0.4], ['crow', 17, 0.4]] },
  z05: { beds: [['lava', 0.95], ['rumble', 0.4]], points: [['bubble', 3.5, 0.55], ['rockfall', 19, 0.4], ['steam', 11, 0.4]] },
  z06: { beds: [['vent', 0.6], ['elec', 0.4]], points: [['drip', 4, 0.6], ['chain', 11, 0.55], ['flies', 8, 0.4], ['creak', 17, 0.35]] },
  z07: { beds: [['wind', 0.55], ['elec', 0.25]], points: [['static', 10, 0.45], ['siren', 27, 0.45], ['dog', 33, 0.3], ['clank', 19, 0.35]] },
  z08: { beds: [['elec', 0.65], ['vent', 0.55]], points: [['zap', 8, 0.5], ['drip', 5, 0.5], ['clank', 21, 0.4]] },
  z09: { beds: [['hollow', 0.5], ['wind', 0.45]], points: [['crow', 11, 0.45], ['creak', 10, 0.5], ['owl', 27, 0.35], ['chime', 29, 0.25]] },
  z10: { beds: [['lava', 0.8], ['fire', 0.35], ['rumble', 0.6]], points: [['eruption', 14, 0.6], ['bubble', 5, 0.45], ['rockfall', 17, 0.4]] },
  renshujo: { beds: [['wind', 0.45]], points: [['bird', 12, 0.45], ['flag', 19, 0.3]] },
};

export const FALLBACK_AIR: StageAir = { beds: [['wind', 0.6]], points: [['bird', 14, 0.35]] };

export const stageAir = (id: string): StageAir => STAGE_AIR[id] ?? FALLBACK_AIR;
