import type { ThemeConfig } from 'antd';

/** Ant Design 6 主题:对齐糖果色 token,只做基础控件的中性底座,视觉个性在 CSS Modules 里。 */
export const theme: ThemeConfig = {
  token: {
    colorPrimary: '#ff6b9d',
    colorInfo: '#4fb2f6',
    colorSuccess: '#35c79a',
    colorWarning: '#ffa85c',
    colorError: '#ff8799',
    colorTextBase: '#46233b',
    colorText: '#46233b',
    colorTextSecondary: '#93798c',
    colorBorder: '#f3e2e9',
    colorBorderSecondary: '#f3e2e9',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    borderRadius: 12,
    borderRadiusLG: 18,
    fontFamily:
      "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', system-ui, sans-serif",
    fontSize: 16,
    controlHeight: 44,
  },
  components: {
    Button: {
      borderRadius: 999,
      fontWeight: 600,
      controlHeight: 46,
      paddingInline: 22,
    },
    Modal: {
      borderRadiusLG: 24,
    },
    Switch: {
      colorPrimary: '#ff6b9d',
    },
    Segmented: {
      itemSelectedBg: '#ff6b9d',
      itemSelectedColor: '#ffffff',
      trackBg: '#f6e7ee',
      borderRadius: 999,
    },
    Progress: {
      defaultColor: '#ff6b9d',
    },
  },
};
