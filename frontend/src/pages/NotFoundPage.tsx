import { Link } from 'react-router-dom';
import { EmptyIllustration } from '../components/Illustrations';
import styles from './NotFoundPage.module.css';

export function NotFoundPage() {
  return (
    <div className="screen">
      <div className={styles.wrap}>
        <div className={styles.ill}>
          <EmptyIllustration kind="goal" />
        </div>
        <h1 className={styles.title}>走丢了</h1>
        <p className={styles.hint}>这个页面不存在,回到首页继续吧。</p>
        <Link viewTransition to="/" className="btn btn-primary">
          回首页
        </Link>
      </div>
    </div>
  );
}
