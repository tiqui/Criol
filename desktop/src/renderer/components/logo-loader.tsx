import styles from './logo-loader.module.css';

/** Carregamento da biblioteca: o círculo girando vira o C do Criol, em loop. */
export function LogoLoader({ size }: { size: number }) {
    return (
        <svg aria-hidden className={styles.loader} height={size} viewBox="27 27 54 54" width={size}>
            {/* O traço começa em 45°, na ponta de baixo do C, e anda no sentido do relógio. */}
            <circle className={styles.arc} cx="54" cy="54" pathLength={100} r="22" transform="rotate(45 54 54)" />
            <circle className={styles.dot} cx="54" cy="54" r="6.5" />
        </svg>
    );
}
