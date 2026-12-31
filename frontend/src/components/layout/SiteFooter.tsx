import { ArrowUpRight, Sparkles } from 'lucide-react';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <a className="site-brand" href="/" aria-label="FlowPilot homepage">
          <Sparkles size={20} aria-hidden="true" /> FlowPilot
        </a>
        <nav aria-label="Footer">
          <a href="/privacy">Privacy</a>
          <a href="/#how-it-works">Product guide</a>
          <a href="https://github.com/yashcodesit/FlowPilot">
            GitHub <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </nav>
      </div>
    </footer>
  );
}
