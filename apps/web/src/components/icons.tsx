// Icone lineari a tratto sottile, disegnate in SVG: nessun pacchetto di icone.
// Sono decorative (aria-hidden): il nome accessibile lo dà l'elemento che le contiene.
import type { ReactNode, SVGProps } from 'react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

// `size` è in pixel del riferimento: diventa rem, così l'icona segue il fattore di scala di globals.css.
function Svg({ size = 22, children, ...rest }: IconProps & { children: ReactNode }) {
  const length = `${size / 16}rem`;
  return (
    <svg
      width={length}
      height={length}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const HomeIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.5H9v5.5H5.5A1.5 1.5 0 0 1 4 19z" />
  </Svg>
);

export const CalendarIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    <path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" strokeWidth={2.2} />
  </Svg>
);

export const DeadlineIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="5" y="4" width="14" height="17" rx="2.5" />
    <path d="M9 4V3h6v1M8.5 10.5l1.5 1.5 3-3M8.5 16h7" />
  </Svg>
);

export const ClientsIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
    <path d="M15.5 5.6a3 3 0 0 1 0 5.8M17.5 14.8c1.6.6 2.7 2.2 3 4.7" />
  </Svg>
);

export const InvoiceIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 3.5h8.5L19 8v12.5H6z" />
    <path d="M14 3.5V8h5M9 12h6M9 15.5h6M9 8.5h2" />
  </Svg>
);

export const SettingsIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
  </Svg>
);

export const LogoutIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M14 4.5h3.5A1.5 1.5 0 0 1 19 6v12a1.5 1.5 0 0 1-1.5 1.5H14" />
    <path d="M10 8l-4 4 4 4M6 12h9" />
  </Svg>
);

export const ChevronLeftIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="m14.5 6-6 6 6 6" />
  </Svg>
);

export const ChevronRightIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="m9.5 6 6 6-6 6" />
  </Svg>
);

export const PlusIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const CheckIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="m5.5 12.5 4 4 9-9" />
  </Svg>
);

export const SparkIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 3.5 13.8 10l6.7 2-6.7 2L12 20.5 10.2 14l-6.7-2 6.7-2z" />
  </Svg>
);

export const ShieldIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z" />
    <path d="m9 12 2.2 2.2L15.5 10" />
  </Svg>
);

export const EuroIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M17.5 6.5A6.5 6.5 0 1 0 17.5 17.5" />
    <path d="M4.5 10.5h9M4.5 13.5h9" />
  </Svg>
);

export const NoteIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="4.5" y="4" width="15" height="16.5" rx="2.5" />
    <path d="M8.5 9h7M8.5 12.5h7M8.5 16h4" />
  </Svg>
);

export const StarIcon = (props: IconProps & { filled?: boolean }) => {
  const { filled = false, ...rest } = props;
  return (
    <Svg {...rest} fill={filled ? 'currentColor' : 'none'}>
      <path d="m12 3.8 2.5 5.1 5.6.8-4 3.9 1 5.6-5.1-2.6-5 2.6 1-5.6-4.1-3.9 5.6-.8z" />
    </Svg>
  );
};

export const ClockIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);

/** Fornitori: un pacco. */
export const SupplierIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 3.5 19.5 7.5v9L12 20.5l-7.5-4v-9z" />
    <path d="M4.5 7.5 12 11.5l7.5-4M12 11.5v9M8.2 5.5l7.5 4" />
  </Svg>
);

/** CRM: imbuto delle trattative. */
export const FunnelIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 5h16l-6 7.5V19l-4 1.5v-8z" />
  </Svg>
);

/** Agente di vendita: un tesserino. */
export const BadgeIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="5" y="3.5" width="14" height="17" rx="2.5" />
    <circle cx="12" cy="10" r="2.6" />
    <path d="M8.2 17c.6-1.9 2-2.9 3.8-2.9s3.2 1 3.8 2.9M10 3.5v2h4v-2" />
  </Svg>
);

/** Contratti: un foglio con la firma. */
export const ContractIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 3.5h8.5L19 8v12.5H6z" />
    <path d="M14 3.5V8h5M9 10h5M9 13h6" />
    <path d="M9 17.5c1-1.2 1.8-1.2 2.3 0 .5 1 1.2 1 2.2-.3l.8 1h1.2" />
  </Svg>
);

/** Abbonamenti: frecce del rinnovo periodico. */
export const RepeatIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M17 3.5 20 6.5l-3 3" />
    <path d="M4 11.5v-1a4 4 0 0 1 4-4h12" />
    <path d="M7 20.5 4 17.5l3-3" />
    <path d="M20 12.5v1a4 4 0 0 1-4 4H4" />
  </Svg>
);

/** F24: ricevuta con il segno di percentuale. */
export const TaxIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3z" />
    <path d="m9.5 14.5 5-6" />
    <circle cx="9.8" cy="9" r="1" />
    <circle cx="14.2" cy="14" r="1" />
  </Svg>
);

/** Provvigioni: mano che riceve una moneta. */
export const CommissionIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="15" cy="7.5" r="3.5" />
    <path d="M15 6v3" />
    <path d="M3 14.5h3.5l3.2 1.6h3.6a1.4 1.4 0 0 1 0 2.8H9.5" />
    <path d="M13.3 18.9 18.6 16a1.6 1.6 0 0 1 2 2.4l-5.4 3.1H9.7L6.5 20H3" />
  </Svg>
);

/** Posta: busta chiusa. */
export const MailIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
    <path d="m4 7.5 8 6 8-6" />
  </Svg>
);

/** Approvazioni: timbro del consenso. */
export const StampIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M9.5 4.5a2.5 2.5 0 0 1 5 0c0 1.6-1 2.6-1 4.5V11h-3V9c0-1.9-1-2.9-1-4.5Z" />
    <path d="M5 13.5a2.5 2.5 0 0 1 2.5-2.5h9a2.5 2.5 0 0 1 2.5 2.5V16H5v-2.5Z" />
    <path d="M4 19.5h16" />
  </Svg>
);

/** Ricerca: lente. */
export const SearchIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="11" cy="11" r="6" />
    <path d="m20 20-4.5-4.5" />
  </Svg>
);

/** Da guardare: campanella. */
export const BellIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2H5z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </Svg>
);

/** Cruscotto dell'amministrazione: barre su un asse. */
export const ChartIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 20.5h16" />
    <path d="M6.5 17v-5M11 17V7M15.5 17v-7M20 17V4.5" />
  </Svg>
);

/** Allarme: triangolo con il punto esclamativo. */
export const AlertIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 4 21 19.5H3z" />
    <path d="M12 10v4.5M12 17.2h.01" />
  </Svg>
);

/** Attenzione: cerchio con il punto esclamativo. */
export const AttentionIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.8v5M12 15.8h.01" />
  </Svg>
);
