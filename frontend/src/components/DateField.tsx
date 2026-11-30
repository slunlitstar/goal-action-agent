import { DatePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import styles from './DateField.module.css';

type Props = {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  ariaLabel?: string;
};

/**
 * 统一日期选择控件。
 *
 * 原生 <input type="date"> 的弹窗由系统/浏览器绘制，确认按钮文案（安卓上是「设置」）
 * 页面改不了；这里改用 antd DatePicker + 中文 locale，按钮固定为「确定 / 取消」，
 * 外观沿用全局 .input 的描边与圆角。
 */
export function DateField({ id, value, onChange, min, max, disabled, ariaLabel }: Props) {
  const current = value ? dayjs(value) : null;
  return (
    <span className={styles.wrap}>
      <DatePicker
        id={id}
        className={styles.picker}
        popupClassName="datefield-popup"
        value={current}
        onChange={(date: Dayjs | null) => onChange(date ? date.format('YYYY-MM-DD') : '')}
        format="YYYY-MM-DD"
        allowClear={false}
        needConfirm
        disabled={disabled}
        inputReadOnly
        placeholder="选择日期"
        aria-label={ariaLabel}
        disabledDate={(date) => {
          if (!date) return false;
          if (min && date.isBefore(dayjs(min), 'day')) return true;
          if (max && date.isAfter(dayjs(max), 'day')) return true;
          return false;
        }}
      />
    </span>
  );
}
