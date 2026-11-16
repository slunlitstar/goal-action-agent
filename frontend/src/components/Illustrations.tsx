// 扁平糖果插画:实心色块、圆润轮廓、少量点缀,不用渐变与描边堆砌。

type EmptyKind = 'goal' | 'chat' | 'task' | 'calendar';

/** 首页主视觉:糖果靶心 + 目标小旗 + 漂浮糖豆。 */
export function HeroIllustration() {
  return (
    <svg viewBox="0 0 220 160" role="img" aria-hidden="true" style={{ width: '100%', height: 'auto' }}>
      {/* 背景圆斑 */}
      <circle cx="30" cy="120" r="46" fill="#ffe3ec" />
      <circle cx="196" cy="30" r="26" fill="#e2f2fe" />

      {/* 糖果靶心 */}
      <circle cx="118" cy="82" r="54" fill="#fff0f6" />
      <circle cx="118" cy="82" r="54" fill="none" stroke="#ff6b9d" strokeWidth="2" />
      <circle cx="118" cy="82" r="40" fill="#ff6b9d" />
      <circle cx="118" cy="82" r="26" fill="#ffffff" />
      <circle cx="118" cy="82" r="14" fill="#35c79a" />

      {/* 目标小旗 */}
      <path d="M172 118 Q 176 92 160 66 L 188 72 Q 196 96 184 120 Z" fill="#ffce5c" />
      <path d="M166 60 L 166 136" stroke="#46233b" strokeWidth="5" strokeLinecap="round" />

      {/* 糖豆与星光 */}
      <circle cx="62" cy="34" r="6" fill="#9a7bf5" />
      <circle cx="152" cy="132" r="5" fill="#4fb2f6" />
      <circle cx="24" cy="72" r="4" fill="#ffa85c" />
      <path
        d="M182 108 l2.6 5.2 5.8 0.8 -4.2 4.1 1 5.8 -5.2 -2.7 -5.2 2.7 1 -5.8 -4.2 -4.1 5.8 -0.8 Z"
        fill="#ff6b9d"
      />
      <path
        d="M48 22 l1.8 3.6 4 0.6 -2.9 2.8 0.7 4 -3.6 -1.9 -3.6 1.9 0.7 -4 -2.9 -2.8 4 -0.6 Z"
        fill="#ffce5c"
      />
    </svg>
  );
}

/** 空态插画:按场景切换主体,配色统一。 */
export function EmptyIllustration({ kind }: { kind: EmptyKind }) {
  const accent =
    kind === 'goal' ? '#ff6b9d' : kind === 'chat' ? '#4fb2f6' : kind === 'calendar' ? '#9a7bf5' : '#35c79a';
  return (
    <svg viewBox="0 0 180 140" role="img" aria-hidden="true" style={{ width: '100%', height: 'auto' }}>
      <circle cx="90" cy="70" r="52" fill="#fff0f6" />
      {kind === 'goal' && (
        <>
          <circle cx="90" cy="70" r="34" fill={accent} />
          <circle cx="90" cy="70" r="20" fill="#ffffff" />
          <circle cx="90" cy="70" r="9" fill="#ffce5c" />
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
          <path d="M70 70 l8 8 l16 -16" stroke={accent} strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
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
      <circle cx="44" cy="42" r="4" fill="#ffce5c" />
      <circle cx="140" cy="36" r="4" fill={accent} />
    </svg>
  );
}

/** 装饰性星光,用于标题旁点缀。 */
export function Sparkle({ color = '#ff6b9d', size = 14 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2 l2.4 7.6 L22 12 l-7.6 2.4 L12 22 l-2.4 -7.6 L2 12 l7.6 -2.4 Z"
        fill={color}
      />
    </svg>
  );
}
