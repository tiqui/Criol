import { describe, expect, it } from 'vitest';

import { nextLapOrder, shuffleRemaining } from './queue-order';

const seeded = (seed: number) => () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
};

describe('aleatório', () => {
    it('ao ligar no meio da fila, o que já tocou não volta ao sorteio', () => {
        const queue = ['a', 'b', 'c', 'd', 'e', 'f'];
        const played = new Set(['a', 'b']);
        for (let s = 1; s < 30; s += 1) {
            const out = shuffleRemaining(queue, 2, (x) => played.has(x), seeded(s));
            expect(out.queue.slice(0, 2)).toEqual(['a', 'b']);
            expect(out.queue[out.index]).toBe('c');
            expect(out.queue.slice(3).sort()).toEqual(['d', 'e', 'f']);
        }
    });

    it('músicas puladas antes da atual (que não tocaram) entram no sorteio', () => {
        const queue = ['a', 'b', 'c', 'd'];
        const out = shuffleRemaining(queue, 2, () => false, seeded(7));
        expect(out.index).toBe(0);
        expect(out.queue[0]).toBe('c');
        expect(out.queue.slice(1).sort()).toEqual(['a', 'b', 'd']);
    });

    it('sem música atual, sorteia tudo', () => {
        const out = shuffleRemaining(['a', 'b', 'c'], -1, () => false, seeded(3));
        expect(out.index).toBe(-1);
        expect([...out.queue].sort()).toEqual(['a', 'b', 'c']);
    });

    it('repetir tudo: cada volta tem uma ordem nova e a atual vai para o fim', () => {
        const queue = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
        const orders = new Set<string>();
        for (let s = 1; s < 20; s += 1) {
            const out = nextLapOrder(queue, queue.length - 1, seeded(s))!;
            expect(out[out.length - 1]).toBe('h');
            expect([...out].sort()).toEqual([...queue].sort());
            orders.add(out.join(''));
        }
        expect(orders.size).toBeGreaterThan(10);
    });

    it('só sorteia na última música e com pelo menos 3 na fila', () => {
        expect(nextLapOrder(['a', 'b', 'c'], 1)).toBeNull();
        expect(nextLapOrder(['a', 'b'], 1)).toBeNull();
    });
});
