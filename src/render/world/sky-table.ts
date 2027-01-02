/**
 * 空の画像ごとの値。画像を作り直したら、ここも一緒に作り直す。
 * 明るさは、上を向いた面が受ける光の平均が1になるようにそろえてある。
 */
export interface SkyImage {
  /** 太陽(月)が写っている横の位置 0..1 */
  readonly sunU: number;
  /** 平均の明るさ、上向きの偏り、太陽の向きの偏り(球面調和の1次) */
  readonly mean: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly toward: readonly [number, number, number];
  /** 地平線の色。全周の平均、太陽の側、その反対側 */
  readonly horizon: readonly [number, number, number];
  readonly horizonSun: readonly [number, number, number];
  readonly horizonAway: readonly [number, number, number];
  readonly zenith: readonly [number, number, number];
}

export const SKY_IMAGES = {
  altocumulus: {
    sunU: 0.6005, mean: [0.52, 0.569, 0.646], up: [0.226, 0.252, 0.298], toward: [0.215, 0.22, 0.219],
    horizon: [0.987, 1.061, 1.12], horizonSun: [1.649, 1.846, 1.966], horizonAway: [0.72, 0.764, 0.83], zenith: [0.274, 0.371, 0.549],
  },
  breeze: {
    sunU: 0.6383, mean: [0.629, 0.715, 0.827], up: [0.225, 0.251, 0.313], toward: [0.16, 0.173, 0.172],
    horizon: [2.764, 3.199, 2.893], horizonSun: [7.104, 6.952, 4.813], horizonAway: [1.858, 2.283, 2.154], zenith: [0.455, 0.518, 0.707],
  },
  clear: {
    sunU: 0.6, mean: [0.541, 0.837, 1.106], up: [0.14, 0.267, 0.407], toward: [0.195, 0.201, 0.182],
    horizon: [3.339, 3.812, 3.644], horizonSun: [8.122, 7.951, 6.509], horizonAway: [2.256, 2.897, 3.033], zenith: [0.19, 0.488, 0.872],
  },
  coast: {
    sunU: 0.6378, mean: [0.618, 0.709, 0.891], up: [0.22, 0.25, 0.338], toward: [0.195, 0.197, 0.181],
    horizon: [2.348, 2.849, 3.081], horizonSun: [5.77, 6.148, 5.389], horizonAway: [1.69, 2.178, 2.516], zenith: [0.457, 0.522, 0.75],
  },
  cumulus: {
    sunU: 0.5956, mean: [0.409, 0.483, 0.711], up: [0.212, 0.249, 0.369], toward: [0.097, 0.121, 0.174],
    horizon: [0.992, 1.068, 1.3], horizonSun: [1.717, 1.915, 2.315], horizonAway: [0.647, 0.664, 0.833], zenith: [1.039, 1.145, 1.506],
  },
  dark: {
    sunU: 0.4701, mean: [0.428, 0.423, 0.422], up: [0.252, 0.249, 0.251], toward: [0.017, 0.014, 0.011],
    horizon: [0.534, 0.499, 0.464], horizonSun: [0.694, 0.591, 0.494], horizonAway: [0.373, 0.38, 0.388], zenith: [1.222, 1.212, 1.223],
  },
  ember: {
    sunU: 0.6061, mean: [0.679, 0.583, 0.703], up: [0.247, 0.242, 0.343], toward: [0.269, 0.188, 0.149],
    horizon: [3.365, 2.098, 1.284], horizonSun: [12.187, 7.081, 3.435], horizonAway: [0.313, 0.302, 0.39], zenith: [0.778, 0.845, 1.322],
  },
  evening: {
    sunU: 0.6124, mean: [0.524, 0.61, 0.668], up: [0.207, 0.257, 0.306], toward: [0.183, 0.143, 0.081],
    horizon: [0.938, 1.025, 0.989], horizonSun: [0.929, 0.994, 0.945], horizonAway: [0.741, 0.905, 0.988], zenith: [0.28, 0.488, 0.764],
  },
  fair: {
    sunU: 0.6005, mean: [0.507, 0.552, 0.542], up: [0.233, 0.255, 0.255], toward: [0.167, 0.16, 0.13],
    horizon: [1.065, 1.138, 1.016], horizonSun: [1.769, 1.748, 1.42], horizonAway: [0.887, 0.991, 0.936], zenith: [0.356, 0.457, 0.543],
  },
  flat: {
    sunU: 0.2545, mean: [0.428, 0.438, 0.494], up: [0.242, 0.249, 0.284], toward: [0.009, 0.009, 0.011],
    horizon: [0.554, 0.554, 0.593], horizonSun: [0.609, 0.602, 0.635], horizonAway: [0.558, 0.55, 0.586], zenith: [1.173, 1.214, 1.419],
  },
  golden: {
    sunU: 0.5992, mean: [0.445, 0.607, 0.842], up: [0.16, 0.261, 0.406], toward: [0.201, 0.149, 0.099],
    horizon: [1.23, 1.03, 1.098], horizonSun: [3.807, 1.851, 1.282], horizonAway: [0.458, 0.71, 1.001], zenith: [0.24, 0.576, 1.121],
  },
  heavy: {
    sunU: 0.6, mean: [0.431, 0.458, 0.511], up: [0.235, 0.251, 0.283], toward: [0.055, 0.048, 0.035],
    horizon: [0.626, 0.664, 0.696], horizonSun: [0.858, 0.871, 0.839], horizonAway: [0.672, 0.701, 0.744], zenith: [0.941, 1.047, 1.235],
  },
  overcast: {
    sunU: 0.5929, mean: [0.446, 0.478, 0.551], up: [0.231, 0.251, 0.296], toward: [0.073, 0.067, 0.058],
    horizon: [0.541, 0.577, 0.649], horizonSun: [0.616, 0.681, 0.771], horizonAway: [0.472, 0.509, 0.585], zenith: [0.769, 0.878, 1.095],
  },
  patch: {
    sunU: 0.5807, mean: [0.432, 0.451, 0.515], up: [0.241, 0.249, 0.285], toward: [0.122, 0.098, 0.083],
    horizon: [0.416, 0.451, 0.537], horizonSun: [0.688, 0.664, 0.767], horizonAway: [0.214, 0.307, 0.415], zenith: [0.814, 0.896, 1.102],
  },
  snowfall: {
    sunU: 0.608, mean: [0.489, 0.488, 0.471], up: [0.249, 0.251, 0.245], toward: [0.089, 0.073, 0.048],
    horizon: [0.764, 0.753, 0.716], horizonSun: [1.021, 0.97, 0.868], horizonAway: [0.573, 0.594, 0.598], zenith: [0.884, 0.893, 0.886],
  },
  storm: {
    sunU: 0.6002, mean: [0.438, 0.453, 0.494], up: [0.244, 0.25, 0.271], toward: [0.095, 0.094, 0.095],
    horizon: [0.666, 0.702, 0.744], horizonSun: [0.824, 0.9, 0.976], horizonAway: [0.508, 0.536, 0.564], zenith: [1.104, 1.123, 1.205],
  },
  sunset: {
    sunU: 0.6075, mean: [0.5, 0.586, 0.727], up: [0.203, 0.255, 0.341], toward: [0.147, 0.121, 0.083],
    horizon: [1.313, 1.107, 0.974], horizonSun: [2.811, 1.722, 1.037], horizonAway: [1.172, 1.225, 1.232], zenith: [0.304, 0.47, 0.786],
  },
  twilight: {
    sunU: 0.6051, mean: [0.463, 0.51, 0.586], up: [0.225, 0.253, 0.295], toward: [0.064, 0.088, 0.109],
    horizon: [0.985, 0.979, 1.002], horizonSun: [1.758, 1.696, 1.689], horizonAway: [0.865, 0.831, 0.855], zenith: [0.82, 0.97, 1.18],
  },
  warm: {
    sunU: 0.5995, mean: [0.536, 0.664, 0.701], up: [0.18, 0.263, 0.324], toward: [0.197, 0.15, 0.062],
    horizon: [1.881, 1.655, 1.134], horizonSun: [5.877, 4.068, 1.658], horizonAway: [0.769, 0.926, 0.941], zenith: [0.319, 0.612, 0.909],
  },
} as const satisfies Readonly<Record<string, SkyImage>>;

export type SkyId = keyof typeof SKY_IMAGES;
