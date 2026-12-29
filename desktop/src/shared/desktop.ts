/** Conversa entre a interface e o app desktop sobre a bandeja e o fechar da janela. */

/** O que fazer ao fechar a janela: perguntar, continuar em segundo plano ou sair. */
export type CloseAction = 'ask' | 'background' | 'quit';

export type PlayerCommand = 'next' | 'previous' | 'toggle';

/** Opções do menu da bandeja. */
export type TrayCommand = 'open' | 'quit' | PlayerCommand;

/** O que o ícone da bandeja mostra. Os textos vêm da interface, no idioma escolhido. */
export interface TrayState {
    /** "Título · Artista"; vazio quando não há música na fila. */
    song: string;
    playing: boolean;
    /** Cores do tema, para o menu próprio (Windows). */
    colors: { border: string; fg: string; hover: string; muted: string; surface: string };
    labels: { next: string; nothing: string; open: string; pause: string; play: string; previous: string; quit: string };
}

/** Opções de memória do app desktop (só Windows por enquanto). */
export interface PerformancePrefs {
    /** Sem aceleração de vídeo: menos memória, um pouco mais de processador. Vale ao reabrir. */
    saveMemory: boolean;
    /** Pausado e escondido na bandeja por um tempo: fecha a janela e fica só o ícone. */
    unloadInTray: boolean;
}

export interface PerformanceState extends PerformancePrefs {
    /** Como o app está rodando agora (a economia de memória só muda ao reabrir). */
    activeSaveMemory: boolean;
    supported: boolean;
}
