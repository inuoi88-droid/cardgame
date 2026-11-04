/**
 * 公式カード「黎明の大陸」のサムネイル（16:9。オーナーのデザイン「黎明の大陸 16 9」を写したもの。決定事項 #151）。
 * 1280×720 の座標のまま組み、幅に合わせて縮む（.setart がコンテナで、--u＝幅の 1/1280）。色はデザインの値で、UI のトークンではない
 * （絵として扱う。cardScene.ts と同じ考え）。書体は見出しの明朝（--setart-font・--setart-latin で差し替えられる：OGP の画像を作るとき）。
 * - full：公式カードの一覧の上など。星・色の札・足元の文字まで
 * - thumb：選択肢の札の中など小さいとき。題と副題と地平線だけ（細かい文字は読めないので出さない）
 * サイトの OGP の画像（public/og/reimei-1280x720.png）もこの部品を 1280px で撮ったもの
 */
import type { CSSProperties } from 'react';
import { OFFICIAL_ARCHETYPES, OFFICIAL_CARDS } from '../../official/index.ts';
import { cx } from '../util.ts';
import './setArt.css';

/** デザインの文字（書体の切り出しに入るよう、ここに書く。OFFICIAL_SET.name と同じことは tests/setArt.test.ts） */
export const SET_ART_TITLE = '黎明の大陸';
export const SET_ART_KICKER = '第一弾　ドラフトセット';
export const SET_ART_LATIN = 'CONTINENT OF DAWN';
const APP_NAME = '自作カードバトル';

/** 色の札（デザインの5色。汎用は出さない） */
const ARCHETYPE_COLOR: Record<string, string> = {
  poison: '#9be15d',
  beast: '#ffb36b',
  curse: '#e04a63',
  guard: '#d6dde8',
  machine: '#6fa0ff',
};

/** デザインの px を幅に合わせた長さに */
const u = (n: number) => `calc(var(--u) * ${n})`;
const box = (left: number, top: number, width: number, height: number): CSSProperties => ({ position: 'absolute', left: u(left), top: u(top), width: u(width), height: u(height) });

/** 星（x, y, 半径, 不透明度）。デザインのまま */
const STARS: readonly [number, number, number, number][] = [
  [188, 46, 4.5, 0.07], [1176, 36, 4.5, 0.07], [796, 34, 4, 0.06], [64, 58, 1.1, 0.7], [132, 140, 0.8, 0.5], [188, 46, 1.4, 0.85], [246, 212, 0.7, 0.35],
  [298, 96, 1, 0.6], [352, 30, 0.8, 0.5], [410, 170, 1.1, 0.5], [468, 78, 0.7, 0.45], [522, 236, 0.8, 0.28], [574, 40, 1.1, 0.65], [612, 128, 0.7, 0.35],
  [690, 66, 0.9, 0.5], [742, 182, 0.8, 0.32], [796, 34, 1.3, 0.8], [842, 118, 0.7, 0.42], [904, 72, 1, 0.6], [958, 206, 0.8, 0.3], [1012, 42, 0.9, 0.6],
  [1066, 150, 1.1, 0.48], [1118, 88, 0.7, 0.45], [1176, 36, 1.4, 0.85], [1222, 196, 0.8, 0.35], [40, 180, 0.9, 0.4], [1250, 120, 0.9, 0.45], [92, 262, 0.7, 0.25],
  [168, 318, 0.8, 0.2], [330, 286, 0.7, 0.22], [436, 262, 0.6, 0.2], [560, 300, 0.6, 0.15], [728, 290, 0.6, 0.18], [866, 262, 0.7, 0.22], [954, 318, 0.6, 0.18],
  [1096, 272, 0.8, 0.25], [1188, 330, 0.7, 0.18], [236, 380, 0.6, 0.14], [1030, 366, 0.6, 0.14],
];

/** 地平線（山の稜線）。デザインのまま */
const RIDGE =
  'M0 74 L70 70 L130 63 L180 58 L220 62 L262 49 L300 40 L332 33 L362 44 L404 52 L446 60 L490 66 L540 70 L590 73 L640 74 L694 72 L748 68 L798 62 L838 54 L876 46 L910 41 L942 50 L982 58 L1030 62 L1078 57 L1120 62 L1170 68 L1222 71 L1280 73';

const diamond = (size: number, color: string): CSSProperties => ({ width: u(size), height: u(size), transform: 'rotate(45deg)', background: color, flex: 'none' });

export function OfficialSetArt({ variant = 'full', count = OFFICIAL_CARDS.length, className }: { variant?: 'full' | 'thumb'; count?: number; className?: string }) {
  const full = variant === 'full';
  const archetypes = OFFICIAL_ARCHETYPES.filter((a) => ARCHETYPE_COLOR[a.id]);
  return (
    <div className={cx('setart', `setart--${variant}`, className)} role="img" aria-label={`${SET_ART_TITLE}（${SET_ART_KICKER.replace('　', ' ')}・全${count}種）`}>
      <div className="setart__stage" aria-hidden="true">
        <div style={{ ...box(0, 0, 1280, 720), background: 'linear-gradient(180deg, #05060d 0%, #0b0e1d 34%, #141731 58%, #2b2540 72%, #2b2540 100%)' }} />
        {full && (
          <svg viewBox="0 0 1280 440" style={box(0, 0, 1280, 440)}>
            <g fill="#f1ebdc">
              {STARS.map(([x, y, r, o], i) => (
                <circle key={i} cx={x} cy={y} r={r} opacity={o} />
              ))}
            </g>
          </svg>
        )}
        {/* 夜明けの光・輪・太陽 */}
        <div style={{ ...box(90, 310, 1100, 420), borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(246,196,69,0.30) 0%, rgba(233,160,90,0.12) 42%, rgba(233,160,90,0) 100%)' }} />
        <div style={{ ...box(460, 340, 360, 360), boxSizing: 'border-box', borderRadius: '50%', border: `${u(1)} solid rgba(240,207,120,0.14)` }} />
        <div style={{ ...box(500, 380, 280, 280), boxSizing: 'border-box', borderRadius: '50%', border: `${u(1)} solid rgba(240,207,120,0.30)` }} />
        <div
          style={{
            ...box(544, 424, 192, 192),
            borderRadius: '50%',
            background: 'radial-gradient(circle at 50% 38%, #fff8e1 0%, #ffe9a8 34%, #f2c65a 68%, #d39434 100%)',
            boxShadow: `0 0 ${u(70)} ${u(14)} rgba(246,196,69,0.32)`,
          }}
        />
        {/* 大地 */}
        <svg viewBox="0 0 1280 280" style={box(0, 440, 1280, 280)}>
          <defs>
            <linearGradient id="setartGround" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#0c0f1e" />
              <stop offset="0.45" stopColor="#080a14" />
              <stop offset="1" stopColor="#04050a" />
            </linearGradient>
            <linearGradient id="setartRim" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#f0cf78" stopOpacity="0" />
              <stop offset="0.28" stopColor="#f0cf78" stopOpacity="0.28" />
              <stop offset="0.5" stopColor="#ffe89c" stopOpacity="0.95" />
              <stop offset="0.72" stopColor="#f0cf78" stopOpacity="0.28" />
              <stop offset="1" stopColor="#f0cf78" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${RIDGE} L1280 280 L0 280 Z`} fill="url(#setartGround)" />
          <path d={RIDGE} fill="none" stroke="url(#setartRim)" strokeWidth="1.2" />
        </svg>
        <div style={{ ...box(380, 512, 520, 90), borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(246,196,69,0.12) 0%, rgba(246,196,69,0) 100%)' }} />
        {/* 額縁と四隅の菱形 */}
        <div style={{ ...box(24, 24, 1232, 672), boxSizing: 'border-box', border: `${u(1)} solid rgba(233,196,106,0.30)` }} />
        {[
          [20, 20],
          [1251, 20],
          [20, 691],
          [1251, 691],
        ].map(([x, y]) => (
          <div key={`${x}-${y}`} style={{ ...box(x!, y!, 9, 9), transform: 'rotate(45deg)', background: '#e9c46a' }} />
        ))}
        {/* 副題・題・英字 */}
        <div className="setart__row" style={{ top: u(86), gap: u(18) }}>
          <div style={{ width: u(72), height: u(1), background: 'linear-gradient(90deg, rgba(233,196,106,0) 0%, rgba(233,196,106,0.8) 100%)' }} />
          <div style={diamond(7, '#e9c46a')} />
          <p className="setart__kicker">{SET_ART_KICKER}</p>
          <div style={diamond(7, '#e9c46a')} />
          <div style={{ width: u(72), height: u(1), background: 'linear-gradient(90deg, rgba(233,196,106,0.8) 0%, rgba(233,196,106,0) 100%)' }} />
        </div>
        <p className="setart__title" style={{ top: u(128) }}>
          {SET_ART_TITLE}
        </p>
        <p className="setart__latin" style={{ top: u(280) }}>
          {SET_ART_LATIN}
        </p>
        {full && (
          <>
            <div className="setart__row" style={{ top: u(598), gap: u(40) }}>
              {archetypes.map((a) => (
                <div key={a.id} className="setart__arch" style={{ gap: u(10) }}>
                  <div style={diamond(9, ARCHETYPE_COLOR[a.id]!)} />
                  <p>{a.name}</p>
                </div>
              ))}
            </div>
            <p className="setart__foot" style={{ left: u(56), top: u(650) }}>
              {APP_NAME}
            </p>
            <p className="setart__foot" style={{ right: u(56), top: u(650) }}>
              全{count}種
            </p>
          </>
        )}
      </div>
    </div>
  );
}
