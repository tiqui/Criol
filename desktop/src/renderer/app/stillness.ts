/**
 * Animações decorativas (a "respiração" das capas das mixes) param quando ninguém está olhando:
 * janela sem foco ou um minuto sem mexer no app. Cada uma redesenha a tela a cada quadro, o que
 * custava ~17% de um núcleo do processador com o app só aberto no Início.
 *
 * O CSS lê `data-still` no <html> e pausa as animações (que continuam de onde pararam).
 */
const IDLE_MS = 60_000;

export function startStillness() {
    const root = document.documentElement;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let idle = false;

    const apply = () => {
        const still = idle || !document.hasFocus() || document.visibilityState !== 'visible';
        if (still) root.dataset.still = '';
        else delete root.dataset.still;
    };
    const activity = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            idle = true;
            apply();
        }, IDLE_MS);
        if (idle) {
            idle = false;
            apply();
        }
    };

    for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) window.addEventListener(type, activity, { passive: true });
    window.addEventListener('focus', () => {
        activity();
        apply();
    });
    window.addEventListener('blur', apply);
    document.addEventListener('visibilitychange', apply);
    activity();
    apply();
}
