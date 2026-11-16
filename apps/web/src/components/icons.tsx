// Icone dell'interfaccia: sono quelle di Lucide (`lucide-react`, decisione del proprietario del 16/11/2026).
// Questo è l'unico file che importa `lucide-react` e l'unico punto in cui si sceglie quale icona usare per ogni
// significato: pagine e componenti importano soltanto i nomi esportati qui sotto (una prova lo controlla).
// Ogni icona si importa per nome, mai l'intero pacchetto, così nel browser arrivano solo quelle usate.
// Sono decorative (aria-hidden): il nome accessibile lo dà l'elemento che le contiene.
import type { SVGProps } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Bell,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleExclamationPoint,
  ClipboardCheck,
  Clock,
  Euro,
  FilePenLine,
  FileText,
  Funnel,
  HandCoins,
  House,
  IdCardLanyard,
  LogOut,
  Mail,
  NotepadText,
  Package,
  Plus,
  ReceiptText,
  Repeat,
  Search,
  Settings,
  ShieldCheck,
  Sparkle,
  Stamp,
  Star,
  TriangleExclamationPoint,
  Users,
} from 'lucide-react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

/** Tratto comune di tutte le icone, su 24 del viewBox (1.9, decisione del proprietario del 16/11/2026; prima 1.6). */
export const ICON_STROKE_WIDTH = 1.9;

/**
 * Adatta un'icona di Lucide alle nostre regole: `size` è in pixel del riferimento e diventa rem (`size / 16`), così
 * l'icona segue il fattore di scala di globals.css; tratto `ICON_STROKE_WIDTH`, colore del testo, nascosta ai lettori
 * di schermo.
 */
function fromLucide(Glyph: LucideIcon, name: string) {
  function Icon({ size = 22, ...rest }: IconProps) {
    const length = `${size / 16}rem`;
    return (
      <Glyph
        width={length}
        height={length}
        color="currentColor"
        strokeWidth={ICON_STROKE_WIDTH}
        aria-hidden="true"
        focusable="false"
        {...rest}
      />
    );
  }
  Icon.displayName = name;
  return Icon;
}

export const HomeIcon = fromLucide(House, 'HomeIcon');
export const CalendarIcon = fromLucide(CalendarDays, 'CalendarIcon');
/** Scadenze: appunti con la spunta. */
export const DeadlineIcon = fromLucide(ClipboardCheck, 'DeadlineIcon');
export const ClientsIcon = fromLucide(Users, 'ClientsIcon');
export const InvoiceIcon = fromLucide(FileText, 'InvoiceIcon');
export const SettingsIcon = fromLucide(Settings, 'SettingsIcon');
export const LogoutIcon = fromLucide(LogOut, 'LogoutIcon');
export const ChevronLeftIcon = fromLucide(ChevronLeft, 'ChevronLeftIcon');
export const ChevronRightIcon = fromLucide(ChevronRight, 'ChevronRightIcon');
export const PlusIcon = fromLucide(Plus, 'PlusIcon');
export const CheckIcon = fromLucide(Check, 'CheckIcon');
export const SparkIcon = fromLucide(Sparkle, 'SparkIcon');
export const ShieldIcon = fromLucide(ShieldCheck, 'ShieldIcon');
export const EuroIcon = fromLucide(Euro, 'EuroIcon');
export const NoteIcon = fromLucide(NotepadText, 'NoteIcon');

const StarOutline = fromLucide(Star, 'StarIcon');
/** Stella: `filled` la riempie con il colore del testo. */
export const StarIcon = ({ filled = false, ...rest }: IconProps & { filled?: boolean }) => (
  <StarOutline {...rest} fill={filled ? 'currentColor' : 'none'} />
);

export const ClockIcon = fromLucide(Clock, 'ClockIcon');
/** Fornitori: un pacco. */
export const SupplierIcon = fromLucide(Package, 'SupplierIcon');
/** CRM: imbuto delle trattative. */
export const FunnelIcon = fromLucide(Funnel, 'FunnelIcon');
/** Agente di vendita: un tesserino con il cordino. */
export const BadgeIcon = fromLucide(IdCardLanyard, 'BadgeIcon');
/** Contratti: un foglio con la penna della firma. */
export const ContractIcon = fromLucide(FilePenLine, 'ContractIcon');
/** Abbonamenti: frecce del rinnovo periodico. */
export const RepeatIcon = fromLucide(Repeat, 'RepeatIcon');
/** F24: una ricevuta. */
export const TaxIcon = fromLucide(ReceiptText, 'TaxIcon');
/** Provvigioni: mano che riceve le monete. */
export const CommissionIcon = fromLucide(HandCoins, 'CommissionIcon');
/** Posta: busta chiusa. */
export const MailIcon = fromLucide(Mail, 'MailIcon');
/** Approvazioni: timbro del consenso. */
export const StampIcon = fromLucide(Stamp, 'StampIcon');
/** Ricerca: lente. */
export const SearchIcon = fromLucide(Search, 'SearchIcon');
/** Da guardare: campanella. */
export const BellIcon = fromLucide(Bell, 'BellIcon');
/** Cruscotto dell'amministrazione: barre su un asse. */
export const ChartIcon = fromLucide(ChartColumn, 'ChartIcon');
/** Allarme: triangolo con il punto esclamativo. */
export const AlertIcon = fromLucide(TriangleExclamationPoint, 'AlertIcon');
/** Attenzione: cerchio con il punto esclamativo. */
export const AttentionIcon = fromLucide(CircleExclamationPoint, 'AttentionIcon');
