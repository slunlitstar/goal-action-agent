/**
 * 解锁页 → 首页的「药丸展开」转场。
 *
 * 序列：logo 药丸原地放大并顺时针旋转 90°，同一时刻铺满整屏；随后药丸沿中缝
 * 一分为二，上半块向上、下半块向下滑出屏幕，露出首页。
 *
 * 用 DOM + Web Animations API 实现而不是 React 组件：转场进行中会路由跳转，
 * 页面组件随之卸载，挂在 body 上的独立浮层才能活到动画结束。
 */

const TEAL = '#6e8b84';
const BUTTER = '#e3c98e';

const GROW_MS = 600;
const SPLIT_MS = 480;

export function playPillTransition(from: Element, onCovered: () => void): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    onCovered();
    return;
  }

  const rect = from.getBoundingClientRect();
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  if (rect.width <= 0 || viewportW <= 0 || viewportH <= 0) {
    onCovered();
    return;
  }

  // 旋转前的药丸是横向的：宽 = 屏高、高 = 屏宽，转 90° 后正好等于视口。
  const pillW = viewportH;
  const pillH = viewportW;

  const cover = document.createElement('div');
  cover.id = 'pill-transition-cover';
  cover.setAttribute('aria-hidden', 'true');
  cover.style.cssText =
    'position:fixed;inset:0;z-index:9999;pointer-events:auto;overflow:hidden;';

  const pill = document.createElement('div');
  pill.style.cssText = [
    'position:fixed',
    'left:50%',
    'top:50%',
    `width:${pillW}px`,
    `height:${pillH}px`,
    `margin-left:${-pillW / 2}px`,
    `margin-top:${-pillH / 2}px`,
    'transform-origin:50% 50%',
    'overflow:hidden',
    'border-radius:999px',
    'will-change:transform,border-radius',
  ].join(';');

  // 局部坐标里的左右两半；旋转 90° 后分别是屏幕的上半与下半。
  const topHalf = document.createElement('div');
  topHalf.style.cssText =
    `position:absolute;left:0;top:0;width:50%;height:100%;background:${TEAL};will-change:transform;`;
  const bottomHalf = document.createElement('div');
  bottomHalf.style.cssText =
    `position:absolute;left:50%;top:0;width:50%;height:100%;background:${BUTTER};will-change:transform;`;

  pill.append(topHalf, bottomHalf);
  cover.append(pill);
  document.body.appendChild(cover);

  // 起点：与页面上的 logo 完全重合。
  const scale = rect.width / pillW;
  const dx = rect.left + rect.width / 2 - viewportW / 2;
  const dy = rect.top + rect.height / 2 - viewportH / 2;

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    cover.remove();
  };

  const grow = pill.animate(
    [
      {
        transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(0deg)`,
        borderRadius: '999px',
      },
      {
        transform: 'translate(0px, 0px) scale(1) rotate(90deg)',
        borderRadius: '0px',
      },
    ],
    { duration: GROW_MS, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' },
  );

  grow.addEventListener('finish', () => {
    // 此刻药丸已铺满整屏，切到首页(页面在其下方渲染)，再从中缝打开。
    onCovered();
    pill.style.overflow = 'visible';

    const splitOptions: KeyframeAnimationOptions = {
      duration: SPLIT_MS,
      easing: 'cubic-bezier(.32,0,.2,1)',
      fill: 'forwards',
    };
    topHalf.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-100%)' }],
      splitOptions,
    );
    const outgoing = bottomHalf.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }],
      splitOptions,
    );
    outgoing.addEventListener('finish', cleanup);
    window.setTimeout(cleanup, SPLIT_MS + 500);
  });

  grow.addEventListener('cancel', cleanup);
}
