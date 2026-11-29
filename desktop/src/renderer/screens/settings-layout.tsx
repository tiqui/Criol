import type { ReactNode } from 'react';

import styles from './settings.module.css';

/** Uma linha das configurações: título, explicação e o controle à direita. */
export function Row({ children, description, title }: { title: ReactNode; description?: ReactNode; children?: ReactNode }) {
    return (
        <div className={styles.row}>
            <div className={styles.rowText}>
                <strong>{title}</strong>
                {description && <span>{description}</span>}
            </div>
            {children && <div className={styles.rowControl}>{children}</div>}
        </div>
    );
}

export function Group({ children, title }: { title?: string; children: ReactNode }) {
    return (
        <section className={styles.group}>
            {title && <h2>{title}</h2>}
            <div className={styles.groupBody}>{children}</div>
        </section>
    );
}
