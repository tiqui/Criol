import { shuffled } from './auto-dj';

/**
 * Ordem da fila no aleatório (funções puras, testadas à parte).
 *
 * - Ligar o aleatório no meio da fila: o que já tocou fica para trás, na ordem em que estava; só
 *   entra no sorteio o que ainda não tocou.
 * - Com "repetir tudo", cada volta tem um sorteio novo em vez de repetir a mesma ordem.
 */

/** Fila ao ligar o aleatório. `index` -1: nada tocando, tudo é sorteado. */
export function shuffleRemaining<T>(queue: T[], index: number, played: (item: T) => boolean, random = Math.random) {
    const current = queue[index];
    if (current === undefined) return { index: -1, queue: shuffled(queue, random) };
    const others = queue.filter((_, i) => i !== index);
    const before = others.filter(played);
    const rest = shuffled(
        others.filter((item) => !played(item)),
        random,
    );
    return { index: before.length, queue: [...before, current, ...rest] };
}

/**
 * Quando a última música da volta começa: sorteia as outras de novo e põe a atual no fim, para a
 * próxima volta começar por uma ordem nova. Devolve null quando não há o que sortear.
 */
export function nextLapOrder<T>(queue: T[], index: number, random = Math.random): null | T[] {
    if (queue.length < 3 || index !== queue.length - 1) return null;
    return [...shuffled(queue.slice(0, -1), random), queue[index]];
}
