// 莫兰迪扁平药丸插画:低饱和实色块、圆润轮廓、点点角色,不用高饱和糖果色。

type EmptyKind = 'goal' | 'chat' | 'task' | 'calendar';

/** 品牌药丸 logo:左半雾青、右半奶油,像一颗胶囊。 */
export function PillLogo({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size * 0.46} viewBox="0 0 88 40" role="img" aria-label="药丸 logo">
      <rect x="2" y="2" width="84" height="36" rx="18" fill="#6e8b84" />
      <path d="M46 2 h22 a18 18 0 0 1 0 36 h-22 Z" fill="#f3f0e7" />
      <rect
        x="2"
        y="2"
        width="84"
        height="36"
        rx="18"
        fill="none"
        stroke="#2e3634"
        strokeWidth="2.4"
        opacity="0.9"
      />
      <circle cx="27" cy="14.5" r="3.4" fill="#f3f0e7" opacity="0.9" />
    </svg>
  );
}

/** 首页主视觉:一颗带表情的胶囊药丸 + 低饱和点点。 */
export function HeroIllustration() {
  return (
    <svg viewBox="0 0 220 160" role="img" aria-hidden="true" style={{ width: '100%', height: 'auto' }}>
      {/* 背景圆斑 */}
      <circle cx="34" cy="124" r="40" fill="#e1e9de" />
      <circle cx="192" cy="34" r="24" fill="#e3eaf1" />

      {/* 胶囊药丸角色 */}
      <g transform="rotate(-10 110 82)">
        <rect x="52" y="62" width="116" height="44" rx="22" fill="#6e8b84" />
        <path d="M110 62 h36 a22 22 0 0 1 0 44 h-36 Z" fill="#f3f0e7" />
        <rect
          x="52"
          y="62"
          width="116"
          height="44"
          rx="22"
          fill="none"
          stroke="#2e3634"
          strokeWidth="2.4"
          opacity="0.85"
        />
        <circle cx="82" cy="78" r="4.2" fill="#f3f0e7" />
        <circle cx="96" cy="78" r="4.2" fill="#f3f0e7" />
        <path
          d="M82 88 q7 7 14 0"
          stroke="#f3f0e7"
          strokeWidth="3.2"
          fill="none"
          strokeLinecap="round"
        />
      </g>

      {/* 点点与星光 */}
      <circle cx="62" cy="36" r="5" fill="#c9a26e" />
      <circle cx="158" cy="132" r="4.5" fill="#8fa9bf" />
      <path
        d="M182 96 l2.4 5 5.4 0.8 -3.9 3.8 0.9 5.4 -4.8 -2.5 -4.8 2.5 0.9 -5.4 -3.9 -3.8 5.4 -0.8Z"
        fill="#8fae8e"
      />
      <path
        d="M48 22 l1.8 3.6 4 0.6 -2.9 2.8 0.7 4 -3.6 -1.9 -3.6 1.9 0.7 -4 -2.9 -2.8 4 -0.6Z"
        fill="#a99bc0"
      />
    </svg>
  );
}

/** 空态插画:按场景切换主体,配色统一。 */
export function EmptyIllustration({ kind }: { kind: EmptyKind }) {
  const accent =
    kind === 'goal'
      ? '#6e8b84'
      : kind === 'chat'
        ? '#8fa9bf'
        : kind === 'calendar'
          ? '#a99bc0'
          : '#8fae8e';
  return (
    <svg viewBox="0 0 180 140" role="img" aria-hidden="true" style={{ width: '100%', height: 'auto' }}>
      <circle cx="90" cy="70" r="52" fill="#efe9dc" />
      {kind === 'goal' && (
        <>
          <circle cx="90" cy="70" r="34" fill={accent} />
          <circle cx="90" cy="70" r="20" fill="#ffffff" />
          <circle cx="90" cy="70" r="9" fill="#e3c98e" />
        </>
      )}
      {kind === 'chat' && (
        <>
          <rect x="58" y="44" width="64" height="44" rx="16" fill={accent} />
          <path d="M76 88 L82 100 L88 88 Z" fill={accent} />
          <circle cx="76" cy="66" r="3.4" fill="#fff" />
          <circle cx="90" cy="66" r="3.4" fill="#fff" />
          <circle cx="104" cy="66" r="3.4" fill="#fff" />
        </>
      )}
      {kind === 'task' && (
        <>
          <rect x="56" y="44" width="68" height="52" rx="14" fill="#fff" stroke={accent} strokeWidth="3" />
          <path
            d="M70 70 l8 8 l16 -16"
            stroke={accent}
            strokeWidth="5"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {kind === 'calendar' && (
        <>
          <rect x="54" y="40" width="72" height="60" rx="14" fill="#fff" stroke={accent} strokeWidth="3" />
          <path d="M54 58 h72" stroke={accent} strokeWidth="3" />
          <circle cx="70" cy="76" r="4" fill={accent} />
          <circle cx="90" cy="76" r="4" fill={accent} />
          <circle cx="110" cy="76" r="4" fill={accent} />
          <path d="M70 40 v-8 M110 40 v-8" stroke={accent} strokeWidth="4" strokeLinecap="round" />
        </>
      )}
      <circle cx="44" cy="42" r="4" fill="#e3c98e" />
      <circle cx="140" cy="36" r="4" fill={accent} />
    </svg>
  );
}

/** 装饰性星光,用于标题旁点缀。 */
export function Sparkle({ color = '#6e8b84', size = 14 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2 l2.4 7.6 L22 12 l-7.6 2.4 L12 22 l-2.4 -7.6 L2 12 l7.6 -2.4 Z"
        fill={color}
      />
    </svg>
  );
}
