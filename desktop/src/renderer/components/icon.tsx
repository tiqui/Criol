import type { CSSProperties } from 'react';
import type { IconBaseProps, IconType } from 'react-icons';
import {
    LuArrowDownUp, LuArrowLeft, LuAudioLines, LuCalendar, LuChartColumn, LuCheck, LuChevronDown, LuChevronLeft,
    LuChevronRight, LuChevronUp, LuCircleAlert, LuCirclePlay, LuClock, LuCompass, LuCopy, LuDisc3, LuDownload, LuEllipsis,
    LuFlame, LuFolder, LuFolderOpen, LuGauge, LuGlobe, LuGripVertical, LuHardDrive, LuHeart, LuHistory, LuHouse,
    LuImage, LuInfinity, LuInfo, LuLayoutGrid, LuLibrary, LuList, LuListEnd, LuListMusic, LuListPlus, LuListX,
    LuLoaderCircle, LuLock, LuLogOut, LuMaximize2, LuMenu, LuMicVocal, LuMinimize2, LuMinus, LuMoon, LuMoonStar, LuMusic, LuPalette,
    LuPanelLeft, LuPanelRight, LuPause, LuPencil, LuPin, LuPlay, LuPlus, LuRadio, LuRefreshCw, LuRepeat, LuRepeat1, LuRotateCcw, LuRotateCw,
    LuSearch, LuServer, LuSettings, LuShieldCheck, LuShuffle, LuSkipBack, LuSkipForward, LuSlidersHorizontal,
    LuSparkles, LuSquare, LuStar, LuSun, LuSunrise, LuTags, LuTimer, LuTrash2, LuTrophy, LuUpload, LuUser, LuUserPen,
    LuUsers, LuVolume1, LuVolume2, LuVolumeX, LuWandSparkles, LuX,
} from 'react-icons/lu';

/**
 * Navegar: o C aberto do símbolo do Criol virado de lado, com uma agulha de
 * bússola saindo pela abertura (explorar além do que você já ouve).
 */
function CriolBrowse({ className, fill: _fill, size = 24, strokeWidth = 2, style, ...rest }: IconBaseProps) {
    return (
        <svg
            className={className}
            fill="none"
            height={size}
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
            style={style}
            viewBox="0 0 24 24"
            width={size}
            {...rest}
        >
            <path d="M12 2.5A9.5 9.5 0 1 0 21.5 12" />
            <path d="M19.5 4.5 13.4 13.4 7.6 16.4 10.6 10.6Z" />
            <path d="M19.5 4.5 13.4 13.4 10.6 10.6Z" fill="currentColor" />
        </svg>
    );
}

const ICONS = {
    browse: CriolBrowse,
    add: LuPlus,
    addToPlaylist: LuListPlus,
    album: LuDisc3,
    alert: LuCircleAlert,
    artist: LuUsers,
    audio: LuAudioLines,
    back: LuArrowLeft,
    calendar: LuCalendar,
    chart: LuChartColumn,
    check: LuCheck,
    chevronDown: LuChevronDown,
    chevronLeft: LuChevronLeft,
    chevronRight: LuChevronRight,
    chevronUp: LuChevronUp,
    clear: LuListX,
    clock: LuClock,
    close: LuX,
    copy: LuCopy,
    compass: LuCompass,
    download: LuDownload,
    drag: LuGripVertical,
    edit: LuPencil,
    editProfile: LuUserPen,
    favorite: LuHeart,
    flame: LuFlame,
    folder: LuFolder,
    folderOpen: LuFolderOpen,
    genre: LuTags,
    grid: LuLayoutGrid,
    history: LuHistory,
    home: LuHouse,
    image: LuImage,
    infinity: LuInfinity,
    info: LuInfo,
    library: LuLibrary,
    list: LuList,
    loader: LuLoaderCircle,
    lock: LuLock,
    logout: LuLogOut,
    lyrics: LuMicVocal,
    maximize: LuMaximize2,
    mediaNext: LuSkipForward,
    mediaPause: LuPause,
    mediaPlay: LuPlay,
    mediaPrevious: LuSkipBack,
    menu: LuMenu,
    minimize: LuMinimize2,
    minus: LuMinus,
    moon: LuMoon,
    moonStar: LuMoonStar,
    more: LuEllipsis,
    music: LuMusic,
    palette: LuPalette,
    panelLeft: LuPanelLeft,
    panelRight: LuPanelRight,
    pin: LuPin,
    playCircle: LuCirclePlay,
    playlist: LuListMusic,
    queue: LuListEnd,
    radio: LuRadio,
    refresh: LuRefreshCw,
    repeat: LuRepeat,
    repeatOne: LuRepeat1,
    rewind: LuRotateCcw,
    forward: LuRotateCw,
    search: LuSearch,
    server: LuServer,
    settings: LuSettings,
    shield: LuShieldCheck,
    shuffle: LuShuffle,
    sliders: LuSlidersHorizontal,
    sort: LuArrowDownUp,
    sparkles: LuSparkles,
    speed: LuGauge,
    square: LuSquare,
    star: LuStar,
    sun: LuSun,
    sunrise: LuSunrise,
    timer: LuTimer,
    trash: LuTrash2,
    trophy: LuTrophy,
    upload: LuUpload,
    user: LuUser,
    volume: LuVolume2,
    volumeLow: LuVolume1,
    volumeMute: LuVolumeX,
    wand: LuWandSparkles,
    web: LuGlobe,
    disk: LuHardDrive,
} satisfies Record<string, IconType>;

export type IconName = keyof typeof ICONS;

interface IconProps {
    name: IconName;
    size?: number;
    className?: string;
    style?: CSSProperties;
    /** Preenche o ícone (coração/estrela ativos). */
    filled?: boolean;
    strokeWidth?: number;
}

export function Icon({ className, filled, name, size = 20, strokeWidth = 2, style }: IconProps) {
    const Component = ICONS[name];
    return (
        <Component
            aria-hidden
            className={className}
            fill={filled ? 'currentColor' : 'none'}
            size={size}
            strokeWidth={strokeWidth}
            style={{ flexShrink: 0, ...style }}
        />
    );
}
