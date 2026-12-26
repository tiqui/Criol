import type { TrayCommand, TrayState } from '@shared/desktop';

import './tray-menu.css';

/** Menu do ícone da bandeja (Windows): largura fixa, e o nome comprido da música passa em loop. */
const SPEED = 34; // px por segundo
const HOLD = 1600; // parado no começo de cada volta, para dar tempo de ler
const SEPARATOR = '      •      ';

const api = window.criolTray!;
const box = document.querySelector<HTMLDivElement>('.song')!;
const text = box.querySelector('span')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')];
let shown = '';
let animation: Animation | null = null;

/** Cabe: parado. Não cabe: o texto sai por um lado enquanto a cópia dele entra pelo outro. */
function showSong(song: string) {
    if (song === shown) return;
    shown = song;
    animation?.cancel();
    animation = null;
    box.classList.remove('long');
    text.textContent = song;
    const style = getComputedStyle(box);
    const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (text.getBoundingClientRect().width <= room) return;
    box.classList.add('long');
    text.textContent = song + SEPARATOR;
    const distance = text.getBoundingClientRect().width;
    text.textContent += song;
    const travel = (distance / SPEED) * 1000;
    const duration = HOLD + travel;
    animation = text.animate(
        [{ transform: 'none' }, { offset: HOLD / duration, transform: 'none' }, { transform: `translateX(${-distance}px)` }],
        { duration, iterations: Infinity },
    );
}

api.onState(({ colors, labels, playing, song }: TrayState) => {
    for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--${name}`, value);
    const names: Record<TrayCommand, string> = { ...labels, toggle: playing ? labels.pause : labels.play };
    for (const button of buttons) {
        const command = button.dataset.command as TrayCommand;
        button.textContent = names[command];
        button.disabled = !song && command !== 'open' && command !== 'quit';
    }
    showSong(song || labels.nothing);
});

api.onOpen(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    // Cada abertura começa a ler o nome do início.
    if (animation) animation.currentTime = 0;
});

for (const button of buttons) button.addEventListener('click', () => api.run(button.dataset.command as TrayCommand));

window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') api.close();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const usable = buttons.filter((b) => !b.disabled);
    const current = usable.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    usable[current < 0 ? (step > 0 ? 0 : usable.length - 1) : (current + step + usable.length) % usable.length].focus();
});
