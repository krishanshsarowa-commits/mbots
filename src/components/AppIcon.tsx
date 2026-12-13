import {
  BookOpen,
  Briefcase,
  Calendar,
  CreditCard,
  Globe,
  Mail,
  MessageSquare,
  Plug,
  Receipt,
  Table2,
  Terminal,
} from 'lucide-react';

export function AppIcon({
  iconKey,
  className = 'h-4 w-4',
}: {
  iconKey: string;
  className?: string;
}) {
  switch (iconKey) {
    case 'mail':
      return <Mail className={className} aria-hidden="true" />;
    case 'calendar':
      return <Calendar className={className} aria-hidden="true" />;
    case 'message':
      return <MessageSquare className={className} aria-hidden="true" />;
    case 'book':
      return <BookOpen className={className} aria-hidden="true" />;
    case 'briefcase':
      return <Briefcase className={className} aria-hidden="true" />;
    case 'credit-card':
      return <CreditCard className={className} aria-hidden="true" />;
    case 'receipt':
      return <Receipt className={className} aria-hidden="true" />;
    case 'table':
      return <Table2 className={className} aria-hidden="true" />;
    case 'terminal':
      return <Terminal className={className} aria-hidden="true" />;
    case 'globe':
      return <Globe className={className} aria-hidden="true" />;
    default:
      return <Plug className={className} aria-hidden="true" />;
  }
}
