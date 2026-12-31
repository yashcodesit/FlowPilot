import { ArrowUpRight, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';

export function SiteFooter({ signedIn = false }: { signedIn?: boolean }) {
  const brand = <><Sparkles size={20} aria-hidden="true" /> FlowPilot</>;
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        {signedIn
          ? <Link className="site-brand" to="/dashboard" aria-label="FlowPilot dashboard">{brand}</Link>
          : <a className="site-brand" href="/" aria-label="FlowPilot homepage">{brand}</a>}
        <nav aria-label="Footer">
          <a href="/privacy">Privacy</a>
          {signedIn ? <Link to="/sample">Sample project</Link> : <a href="/#how-it-works">Product guide</a>}
          <a href="https://github.com/yashcodesit/FlowPilot">
            GitHub <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </nav>
      </div>
    </footer>
  );
}
