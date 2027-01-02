// Navigation icons. One family (Phosphor, regular weight) so every menu reads the same.
import { Article } from '@phosphor-icons/react/dist/csr/Article';
import { Bell } from '@phosphor-icons/react/dist/csr/Bell';
import { BracketsCurly } from '@phosphor-icons/react/dist/csr/BracketsCurly';
import { Broadcast } from '@phosphor-icons/react/dist/csr/Broadcast';
import { Browsers } from '@phosphor-icons/react/dist/csr/Browsers';
import { CalendarDots } from '@phosphor-icons/react/dist/csr/CalendarDots';
import { Certificate } from '@phosphor-icons/react/dist/csr/Certificate';
import { ChatsCircle } from '@phosphor-icons/react/dist/csr/ChatsCircle';
import { ClockCounterClockwise } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise';
import { CloudArrowUp } from '@phosphor-icons/react/dist/csr/CloudArrowUp';
import { CrownSimple } from '@phosphor-icons/react/dist/csr/CrownSimple';
import { CursorClick } from '@phosphor-icons/react/dist/csr/CursorClick';
import { Door } from '@phosphor-icons/react/dist/csr/Door';
import { FileCode } from '@phosphor-icons/react/dist/csr/FileCode';
import { FilmStrip } from '@phosphor-icons/react/dist/csr/FilmStrip';
import { Fingerprint } from '@phosphor-icons/react/dist/csr/Fingerprint';
import { FlowArrow } from '@phosphor-icons/react/dist/csr/FlowArrow';
import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix';
import { GlobeHemisphereWest } from '@phosphor-icons/react/dist/csr/GlobeHemisphereWest';
import { Images } from '@phosphor-icons/react/dist/csr/Images';
import { Kanban } from '@phosphor-icons/react/dist/csr/Kanban';
import { Key } from '@phosphor-icons/react/dist/csr/Key';
import { Lifebuoy } from '@phosphor-icons/react/dist/csr/Lifebuoy';
import { LinkSimple } from '@phosphor-icons/react/dist/csr/LinkSimple';
import { MicrophoneStage } from '@phosphor-icons/react/dist/csr/MicrophoneStage';
import { Network } from '@phosphor-icons/react/dist/csr/Network';
import { PaintBrushBroad } from '@phosphor-icons/react/dist/csr/PaintBrushBroad';
import { Palette } from '@phosphor-icons/react/dist/csr/Palette';
import { PhoneCall } from '@phosphor-icons/react/dist/csr/PhoneCall';
import { PlugsConnected } from '@phosphor-icons/react/dist/csr/PlugsConnected';
import { SealCheck } from '@phosphor-icons/react/dist/csr/SealCheck';
import { ShareNetwork } from '@phosphor-icons/react/dist/csr/ShareNetwork';
import { ShieldCheck } from '@phosphor-icons/react/dist/csr/ShieldCheck';
import { ShieldWarning } from '@phosphor-icons/react/dist/csr/ShieldWarning';
import { SlidersHorizontal } from '@phosphor-icons/react/dist/csr/SlidersHorizontal';
import { Sparkle } from '@phosphor-icons/react/dist/csr/Sparkle';
import { SquaresFour } from '@phosphor-icons/react/dist/csr/SquaresFour';
import { Stack } from '@phosphor-icons/react/dist/csr/Stack';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { UserGear } from '@phosphor-icons/react/dist/csr/UserGear';
import { UsersThree } from '@phosphor-icons/react/dist/csr/UsersThree';
import { HardDrives } from '@phosphor-icons/react/dist/csr/HardDrives';
import { TreeStructure } from '@phosphor-icons/react/dist/csr/TreeStructure';
import { UserCircleGear } from '@phosphor-icons/react/dist/csr/UserCircleGear';
import { SignOut } from '@phosphor-icons/react/dist/csr/SignOut';
import { Sun } from '@phosphor-icons/react/dist/csr/Sun';
import { Moon } from '@phosphor-icons/react/dist/csr/Moon';
import { CircleHalfTilt } from '@phosphor-icons/react/dist/csr/CircleHalfTilt';
import { MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';

const wrap = (Icon, name) => {
  // strokeWidth comes from places that used to render lucide icons; Phosphor sets its own.
  const MenuIcon = ({ strokeWidth, ...props }) => <Icon weight="regular" {...props} />;
  MenuIcon.displayName = `MenuIcon(${name})`;
  return MenuIcon;
};

export const MI = {
  dashboard: wrap(SquaresFour, 'dashboard'),
  shows: wrap(MicrophoneStage, 'shows'),
  calendar: wrap(CalendarDots, 'calendar'),
  showManagement: wrap(SlidersHorizontal, 'showManagement'),
  content: wrap(Article, 'content'),
  media: wrap(Images, 'media'),
  approval: wrap(SealCheck, 'approval'),
  social: wrap(ShareNetwork, 'social'),
  trash: wrap(Trash, 'trash'),
  chat: wrap(ChatsCircle, 'chat'),
  rds: wrap(Broadcast, 'rds'),
  sites: wrap(GlobeHemisphereWest, 'sites'),
  team: wrap(UsersThree, 'team'),
  wordpress: wrap(Browsers, 'wordpress'),
  logs: wrap(ClockCounterClockwise, 'logs'),
  calls: wrap(PhoneCall, 'calls'),
  zerotier: wrap(Network, 'zerotier'),
  xml: wrap(FileCode, 'xml'),
  apiKeys: wrap(Key, 'apiKeys'),
  canva: wrap(PaintBrushBroad, 'canva'),
  tasks: wrap(Kanban, 'tasks'),
  assistant: wrap(Sparkle, 'assistant'),
  apiEndpoints: wrap(PlugsConnected, 'apiEndpoints'),
  video: wrap(FilmStrip, 'video'),
  webview: wrap(CursorClick, 'webview'),
  rooms: wrap(Door, 'rooms'),
  flows: wrap(FlowArrow, 'flows'),
  settings: wrap(GearSix, 'settings'),
  servers: wrap(HardDrives, 'servers'),
  // network
  admins: wrap(CrownSimple, 'admins'),
  environments: wrap(Stack, 'environments'),
  domains: wrap(LinkSimple, 'domains'),
  licenses: wrap(Certificate, 'licenses'),
  support: wrap(Lifebuoy, 'support'),
  notifications: wrap(Bell, 'notifications'),
  branding: wrap(Palette, 'branding'),
  audit: wrap(ShieldWarning, 'audit'),
  userAccess: wrap(UserGear, 'userAccess'),
  security: wrap(ShieldCheck, 'security'),
  backups: wrap(CloudArrowUp, 'backups'),
  explorer: wrap(BracketsCurly, 'explorer'),
  tokens: wrap(Fingerprint, 'tokens'),
  // profile menu & top bar
  network: wrap(TreeStructure, 'network'),
  profile: wrap(UserCircleGear, 'profile'),
  signOut: wrap(SignOut, 'signOut'),
  light: wrap(Sun, 'light'),
  dark: wrap(Moon, 'dark'),
  auto: wrap(CircleHalfTilt, 'auto'),
  search: wrap(MagnifyingGlass, 'search'),
};
