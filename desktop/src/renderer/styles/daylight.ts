/**
 * Tema que segue o dia: claro das 6h às 18h e escuro no resto, sem meio-termo.
 * O tema escolhido é uma das pontas (um tema escuro vale para a noite, um claro para o dia).
 */
import { type Palette, paletteFor } from './themes';

export const DAY_START_HOUR = 6;
export const NIGHT_START_HOUR = 18;

/** Se é noite no minuto do dia (0 a 1439). */
export function isNight(minuteOfDay: number): boolean {
    const m = ((minuteOfDay % 1440) + 1440) % 1440;
    return m < DAY_START_HOUR * 60 || m >= NIGHT_START_HOUR * 60;
}

/** As duas pontas: o tema escolhido é uma delas (escuro = noite; claro = dia). */
export function dayNightPair(themeId: string): [day: Palette, night: Palette] {
    const chosen = paletteFor(themeId);
    return chosen.dark ? [paletteFor('default-light'), chosen] : [chosen, paletteFor('default-dark')];
}

export const minuteOfDay = (date = new Date()) => date.getHours() * 60 + date.getMinutes();

/** Paleta em uso agora: a do tema, ou a do dia/da noite quando segue o dia. */
export function resolvePalette(themeId: string, followDay: boolean, date = new Date()): Palette {
    if (!followDay) return paletteFor(themeId);
    const [day, night] = dayNightPair(themeId);
    return isNight(minuteOfDay(date)) ? night : day;
}
