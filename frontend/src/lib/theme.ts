import type { ThemeConfig } from 'antd';

/** Ant Design 6 主题:对齐莫兰迪药丸 token,只做基础控件的中性底座,视觉个性在 CSS Modules 里。 */
export const theme: ThemeConfig = {
  token: {
    colorPrimary: '#6e8b84',
    colorInfo: '#8fa9bf',
    colorSuccess: '#8fae8e',
    colorWarning: '#c9a26e',
    colorError: '#c08585',
    colorTextBase: '#2e3634',
    colorText: '#2e3634',
    colorTextSecondary: '#66706c',
    colorBorder: '#e6e1d4',
    colorBorderSecondary: '#e6e1d4',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    borderRadius: 13,
    borderRadiusLG: 20,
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
      colorPrimary: '#6e8b84',
    },
    Segmented: {
      itemSelectedBg: '#6e8b84',
      itemSelectedColor: '#f7f4ec',
      trackBg: '#e9e4d8',
      borderRadius: 999,
    },
    Progress: {
      defaultColor: '#6e8b84',
    },
  },
};
