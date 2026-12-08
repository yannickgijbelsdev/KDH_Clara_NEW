import { AlertTriangle, CheckCircle2, Info, OctagonAlert } from 'lucide-react';

const ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, error: OctagonAlert };

/**
 * Inline message in a page. Same card, icon chip and type as the toasts, so a
 * warning looks the same whether it pops up or sits on the page.
 */
export function Notice({ tone = 'info', title, children, action, className = '', ...rest }) {
  const Icon = ICONS[tone] || Info;
  return (
    <div className={`clara-notice ${className}`} role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'} {...rest}>
      <span className={`clara-toast-icon clara-toast-icon--${tone}`}><Icon className="w-4 h-4" /></span>
      <div className="clara-notice-body">
        {title && <p className="clara-notice-title">{title}</p>}
        {children && <div className="clara-notice-text">{children}</div>}
      </div>
      {action && <div className="clara-notice-action">{action}</div>}
    </div>
  );
}

export default Notice;
